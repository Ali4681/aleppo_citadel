import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { canSeeTowers, inScope, roleKeys, type Actor } from '../access/access.js';
import { DEFAULT_COVERAGE_SETTINGS, LEVEL_NAMES, TECHNOLOGIES, normaliseSettings, type CoverageSettings, type Operator } from './coverage.math.js';
import {
  ALL_OPERATORS,
  SETTING_KEY,
  operatorChoices,
  TECHNOLOGY_CHOICES,
  aggregate,
  buildCoverage,
  countBuildings,
  countDrops,
  coverageVersion,
  encodeRaster,
  levelAt,
  rasterKey,
  type CountTable,
  type CoverageState,
  type OperatorChoice,
  type TechnologyChoice,
} from './coverage.engine.js';
import type { CoverageSettingsDto } from './telecom.dto.js';

/** How often a request may check the database for changes made outside this process (a seed, another instance). */
const VERSION_CHECK_MS = 10_000;

export function demandTowers(actor: Actor) {
  if (!canSeeTowers(actor))
    throw new ForbiddenException({ message: 'Your role does not cover telecom towers.', code: 'UTILITY_FORBIDDEN', utilityType: 'TELECOMMUNICATIONS' });
}

/**
 * The coverage estimate, kept in memory and computed in the background: on start, after every tower change (create,
 * edit, move, status, delete, restore), after a settings change, and when the database changed outside this process.
 * Requests are answered from the last state while a new one is computed (`computing: true`), so the map never waits.
 */
@Injectable()
export class CoverageService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Coverage');
  private state: CoverageState | null = null;
  private running: Promise<CoverageState> | null = null;
  private again = false;
  private checkedAt = 0;
  private counts: { version: string; all: CountTable } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    if (process.env.VITEST || process.env.SKIP_COVERAGE_WARMUP === '1') return;
    void this.refresh().catch(() => undefined);
  }

  /** Starts a recompute (or queues one after the running one); resolves with the new state. */
  refresh(): Promise<CoverageState> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    const run = async (): Promise<CoverageState> => {
      try {
        do {
          this.again = false;
          const state = await buildCoverage(this.prisma as never, this.state);
          this.state = state;
          this.checkedAt = Date.now();
          this.logger.log(
            `coverage ready: ${state.grid.columns}×${state.grid.rows} cells of ${state.grid.cellM} m, ${state.propagated} tower(s) computed, ${state.reused} reused, ${state.tookMs} ms`,
          );
        } while (this.again);
        return this.state!;
      } catch (error) {
        this.logger.error(`coverage failed: ${(error as Error).message}`);
        throw error;
      } finally {
        this.running = null;
      }
    };
    this.running = run();
    return this.running;
  }

  /** The current state; the first request waits for the first computation, later ones get the last state at once. */
  async current(): Promise<{ state: CoverageState; computing: boolean }> {
    if (!this.state) return { state: await (this.running ?? this.refresh()), computing: false };
    if (!this.running && Date.now() - this.checkedAt > VERSION_CHECK_MS) {
      this.checkedAt = Date.now();
      const version = await coverageVersion(this.prisma as never);
      if (version.all !== this.state.version) void this.refresh().catch(() => undefined);
    }
    return { state: this.state, computing: Boolean(this.running) };
  }

  private allCounts(state: CoverageState) {
    if (this.counts?.version !== state.version || !this.counts) this.counts = { version: state.version, all: countBuildings(state, state.rasters, () => true) };
    return this.counts.all;
  }
  private includeFor(state: CoverageState, actor: Actor) {
    return actor.allAreas ? () => true : (index: number) => inScope(actor, state.buildings.district[index]);
  }

  /**
   * The grid, the rasters (best server per operator id × technology, Int8 dBm, base64; only operators whose towers
   * count, i.e. ACTIVE ones) and the level thresholds. `operators` limits the rasters sent.
   */
  async coverage(actor: Actor, operators?: Operator[]) {
    demandTowers(actor);
    const { state, computing } = await this.current();
    const wanted = operators?.length ? state.operators.filter((id) => operators.includes(id)) : state.operators;
    return { ...this.meta(state, computing), rasters: this.encode(state.rasters, wanted) };
  }

  private meta(state: CoverageState, computing: boolean) {
    const { grid, settings } = state;
    return {
      estimate: true,
      computing,
      computedAt: state.computedAt,
      tookMs: state.tookMs,
      grid: {
        west: grid.west,
        south: grid.south,
        east: grid.east,
        north: grid.north,
        columns: grid.columns,
        rows: grid.rows,
        cellM: grid.cellM,
        rowOrder: 'south-to-north',
        noSignal: -128,
      },
      thresholds: Object.fromEntries(
        TECHNOLOGIES.map((technology) => [
          technology,
          { metric: settings.technologies[technology].metric, model: settings.technologies[technology].model, ...settings.technologies[technology].thresholds },
        ]),
      ),
      towers: { active: state.towers.filter((tower) => tower.status === 'ACTIVE').length, total: state.towers.length },
      /** The operator ids with coverage (ACTIVE operators), in their sort order; "ALL" is the strongest of them. */
      operators: state.operators,
    };
  }

  private encode(rasters: CoverageState['rasters'], operators: readonly Operator[]) {
    return Object.fromEntries(
      operators.flatMap((operator) =>
        TECHNOLOGIES.map((technology) => [rasterKey(operator, technology), encodeRaster(rasters.get(rasterKey(operator, technology))!)]),
      ),
    );
  }

  /** Buildings per level for every operator × technology choice, limited to the actor's neighbourhoods. */
  async buildingCounts(actor: Actor) {
    demandTowers(actor);
    const { state, computing } = await this.current();
    const counts = actor.allAreas ? this.allCounts(state) : countBuildings(state, state.rasters, this.includeFor(state, actor));
    return { estimate: true, computing, computedAt: state.computedAt, counts };
  }

  /** The same by external ID (only the level, never the building's record). */
  async buildingByExternalId(externalId: string, actor: Actor) {
    demandTowers(actor);
    const row = await this.prisma.building.findFirst({ where: { externalId, deletedAt: null }, select: { id: true } });
    if (!row) throw new NotFoundException('Building not found.');
    return this.building(row.id, actor);
  }

  /** One building's level per operator and technology (and the strongest operator, "ALL"). */
  async building(id: string, actor: Actor) {
    demandTowers(actor);
    const { state } = await this.current();
    const index = state.buildings.index.get(id);
    if (index === undefined || !inScope(actor, state.buildings.district[index])) throw new NotFoundException('Building not found.');
    const cell = state.buildings.cell[index];
    const levels = Object.fromEntries(
      operatorChoices(state.operators).map((operator) => [
        operator,
        Object.fromEntries(
          TECHNOLOGY_CHOICES.map((technology) => [
            technology,
            LEVEL_NAMES[levelAt(state.rasters, state.settings, cell, operator, technology, state.operators)],
          ]),
        ),
      ]),
    );
    // The signal itself per operator and technology (null where no tower reaches).
    const signal = Object.fromEntries(
      state.operators.map((operator) => [
        operator,
        Object.fromEntries(
          TECHNOLOGIES.map((technology) => {
            const value = cell >= 0 ? state.rasters.get(rasterKey(operator, technology))![cell] : -128;
            return [technology, value > -128 ? value : null];
          }),
        ),
      ]),
    );
    return { estimate: true, buildingId: id, operators: state.operators, levels, signal };
  }

  /**
   * Switch towers off (on top of the current statuses; nothing is saved) and see the coverage left: the rasters
   * without them, the buildings per level, and the buildings whose level drops, per operator and technology.
   */
  async whatIf(
    towerIds: string[],
    actor: Actor,
    view: { operator: OperatorChoice; technology: TechnologyChoice } = { operator: ALL_OPERATORS, technology: 'BEST' },
    limit = 3000,
  ) {
    demandTowers(actor);
    const { state, computing } = await this.current();
    // An operator without coverage (inactive, deleted or unknown) is read as all operators.
    if (view.operator !== ALL_OPERATORS && !state.operators.includes(view.operator)) view = { ...view, operator: ALL_OPERATORS };
    const visible = new Set(state.towers.filter((tower) => inScope(actor, tower.district)).map((tower) => tower.id));
    const off = new Set(towerIds.filter((id) => visible.has(id)));
    const unknown = towerIds.filter((id) => !visible.has(id));
    const after = aggregate(state.grid, state.towers, state.perTower, state.operators, off);
    const include = this.includeFor(state, actor);
    const switchedOff = state.towers.filter((tower) => off.has(tower.id));
    // The buildings (in the actor's areas) whose level drops in the chosen view, for the map to highlight.
    const dropped: { index: number; from: number; to: number }[] = [];
    const { cell } = state.buildings;
    if (off.size)
      for (let index = 0; index < cell.length && dropped.length < limit; index += 1) {
        if (cell[index] < 0 || !include(index)) continue;
        const from = levelAt(state.rasters, state.settings, cell[index], view.operator, view.technology, state.operators),
          to = levelAt(after, state.settings, cell[index], view.operator, view.technology, state.operators);
        if (to < from) dropped.push({ index, from, to });
      }
    const external = dropped.length
      ? new Map(
          (
            await this.prisma.building.findMany({
              where: { id: { in: dropped.map((item) => state.buildings.id[item.index]) } },
              select: { id: true, externalId: true },
            })
          ).map((row) => [row.id, row.externalId]),
        )
      : new Map<string, string | null>();
    return {
      ...this.meta(state, computing),
      towersOff: switchedOff.map((tower) => ({ id: tower.id, name: tower.name, operatorId: tower.operatorId, wasActive: tower.status === 'ACTIVE' })),
      unknownTowerIds: unknown,
      rasters: this.encode(after, state.operators),
      before: actor.allAreas ? this.allCounts(state) : countBuildings(state, state.rasters, include),
      after: countBuildings(state, after, include),
      drops: countDrops(state, state.rasters, after, include),
      view,
      droppedBuildings: dropped.map((item) => {
        const id = state.buildings.id[item.index];
        return { id, externalId: external.get(id) ?? null, from: LEVEL_NAMES[item.from], to: LEVEL_NAMES[item.to] };
      }),
    };
  }

  async settings(actor: Actor) {
    demandTowers(actor);
    const row = await this.prisma.setting.findUnique({ where: { key: SETTING_KEY } });
    return { ...normaliseSettings(row?.value), defaults: DEFAULT_COVERAGE_SETTINGS, saved: Boolean(row), updatedAt: row?.updatedAt ?? null };
  }

  /** Settings → Telecom coverage: merged over the stored values, clamped, written to the change log; recomputes. */
  async saveSettings(dto: CoverageSettingsDto, actor: Actor, context: { ipAddress?: string; userAgent?: string }) {
    const result = await this.prisma.$transaction(async (tx) => {
      const row = await tx.setting.findUnique({ where: { key: SETTING_KEY } });
      const before = normaliseSettings(row?.value);
      const technologies = Object.fromEntries(
        TECHNOLOGIES.map((technology) => {
          const given = (dto.technologies?.[technology] ?? {}) as {
            thresholds?: Partial<CoverageSettings['technologies']['4G']['thresholds']>;
            referenceOffsetDb?: number;
          };
          return [
            technology,
            {
              ...before.technologies[technology],
              ...(given.referenceOffsetDb !== undefined ? { referenceOffsetDb: Number(given.referenceOffsetDb) } : {}),
              thresholds: {
                ...before.technologies[technology].thresholds,
                ...Object.fromEntries(Object.entries(given.thresholds ?? {}).map(([key, value]) => [key, Number(value)])),
              },
            },
          ];
        }),
      );
      const { technologies: _ignored, ...scalars } = dto;
      const after = normaliseSettings({ ...before, ...Object.fromEntries(Object.entries(scalars).filter(([, value]) => value !== undefined)), technologies });
      for (const technology of TECHNOLOGIES) {
        const t = after.technologies[technology].thresholds;
        if (!(t.excellent > t.good && t.good > t.weak))
          throw new BadRequestException({
            message: `${technology}: the thresholds must fall from excellent to good to weak.`,
            code: 'COVERAGE_SETTINGS_INVALID',
          });
      }
      await tx.setting.upsert({
        where: { key: SETTING_KEY },
        create: { key: SETTING_KEY, value: after as unknown as Prisma.InputJsonValue },
        update: { value: after as unknown as Prisma.InputJsonValue },
      });
      await tx.auditEvent.create({
        data: {
          action: 'UPDATE',
          entityType: 'coverage_settings',
          actor: actor.email,
          actorId: actor.id,
          actorRole: roleKeys(actor),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          before: before as unknown as Prisma.InputJsonValue,
          after: after as unknown as Prisma.InputJsonValue,
        },
      });
      return after;
    });
    void this.refresh().catch(() => undefined);
    return result;
  }

  /** Dashboard numbers for the telecom company and directors: buildings per level per operator id (and ALL) × technology. */
  async summary(actor: Actor) {
    if (!canSeeTowers(actor)) return null;
    const { state, computing } = await this.current();
    const counts = actor.allAreas ? this.allCounts(state) : countBuildings(state, state.rasters, this.includeFor(state, actor));
    return { estimate: true, computing, computedAt: state.computedAt, counts };
  }
}
