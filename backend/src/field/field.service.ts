import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { areaScope, inScope, type Actor } from '../access/access.js';
import { scoped } from '../assets/assets.service.js';
import { FieldBuildingsQueryDto } from './field.dto.js';

const BUILDING_FIELDS = {
  id: true,
  externalId: true,
  name: true,
  nameAr: true,
  use: true,
  status: true,
  condition: true,
  material: true,
  district: true,
  address: true,
  levels: true,
  damagePercent: true,
  heritageProtected: true,
  inspectionDate: true,
  updatedAt: true,
  minLongitude: true,
  minLatitude: true,
  maxLongitude: true,
  maxLatitude: true,
} satisfies Prisma.BuildingSelect;
type BuildingRow = Prisma.BuildingGetPayload<{ select: typeof BUILDING_FIELDS }>;
type AssessmentBrief = { id: string; buildingId: string | null; status: string; authorId: string; updatedAt: Date; submittedAt: Date | null };

/**
 * What the field app needs, compact and limited to the engineer's neighbourhoods: their areas, the buildings in them
 * (no geometry and no inline photos, so a whole neighbourhood can be cached on the phone), and one building with its
 * assessment history. Drafts of other people are never shown.
 */
@Injectable()
export class FieldService {
  constructor(private readonly prisma: PrismaService) {}

  async areas(actor: Actor) {
    const scope = areaScope(actor);
    const neighborhoods = await this.prisma.neighborhood.findMany({
      where: scope ? { name: { in: scope } } : {},
      select: { id: true, name: true, nameEn: true },
      orderBy: { name: 'asc' },
    });
    const counts = await this.prisma.building.groupBy({
      by: ['district'],
      where: { deletedAt: null, district: { in: neighborhoods.map((area) => area.name) } },
      _count: { _all: true },
    });
    return {
      allAreas: scope === null,
      areas: neighborhoods.map((area) => ({ ...area, buildings: counts.find((row) => row.district === area.name)?._count._all ?? 0 })),
    };
  }

  async buildings(query: FieldBuildingsQueryDto, actor: Actor) {
    const base: Prisma.BuildingWhereInput = {
      deletedAt: null,
      ...(query.district ? { district: query.district } : {}),
      ...(query.updatedSince ? { updatedAt: { gt: new Date(query.updatedSince) } } : {}),
    };
    const where = scoped(base as Record<string, unknown>, actor) as Prisma.BuildingWhereInput;
    const [rows, total] = await Promise.all([
      this.prisma.building.findMany({ where, select: BUILDING_FIELDS, orderBy: [{ id: 'asc' }], skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.building.count({ where }),
    ]);
    const assessments = await this.prisma.assessment.findMany({
      where: { buildingId: { in: rows.map((row) => row.id) }, OR: [{ status: { not: 'DRAFT' } }, { authorId: actor.id }] },
      select: { id: true, buildingId: true, status: true, authorId: true, updatedAt: true, submittedAt: true },
      orderBy: { updatedAt: 'desc' },
    });
    const byBuilding = new Map<string, AssessmentBrief[]>();
    for (const assessment of assessments) byBuilding.set(assessment.buildingId!, [...(byBuilding.get(assessment.buildingId!) ?? []), assessment]);
    return {
      data: rows.map((row) => this.present(row, byBuilding.get(row.id) ?? [], actor)),
      meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) },
    };
  }

  async building(id: string, actor: Actor) {
    const row = await this.prisma.building.findFirst({
      where: { id, deletedAt: null },
      select: { ...BUILDING_FIELDS, damageNotes: true, footprintAreaSqm: true, constructionYear: true },
    });
    if (!row || !inScope(actor, row.district)) throw new NotFoundException('Building not found.');
    const history = await this.prisma.assessment.findMany({
      where: { buildingId: id, OR: [{ status: { not: 'DRAFT' } }, { authorId: actor.id }] },
      select: {
        id: true,
        status: true,
        changes: true,
        authorId: true,
        rejectionReason: true,
        submittedAt: true,
        reviewedAt: true,
        createdAt: true,
        updatedAt: true,
        clientId: true,
        aiLabel: true,
        aiConfidence: true,
        aiSevereProbability: true,
        aiConfident: true,
        aiModelVersion: true,
        aiOverridden: true,
        author: { select: { id: true, name: true } },
        reviewer: { select: { id: true, name: true } },
        _count: { select: { photos: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
    const { damageNotes, footprintAreaSqm, constructionYear, ...building } = row;
    return {
      ...this.present(
        building,
        history.map((item) => ({ ...item, buildingId: id })),
        actor,
      ),
      damageNotes,
      constructionYear,
      footprintAreaSqm: footprintAreaSqm == null ? null : Number(footprintAreaSqm),
      history: history.map(({ changes, rejectionReason, authorId, _count, ...item }) => ({
        ...item,
        mine: authorId === actor.id,
        photoCount: _count.photos,
        changes: summary(changes as Record<string, unknown>),
        rejectionReason: authorId === actor.id ? rejectionReason : null,
      })),
    };
  }

  private present(row: BuildingRow, assessments: AssessmentBrief[], actor: Actor) {
    const { minLongitude, minLatitude, maxLongitude, maxLatitude, ...building } = row;
    const latest = assessments[0] ?? null;
    const mine = assessments.find((assessment) => assessment.authorId === actor.id) ?? null;
    const pending = assessments.find((assessment) => assessment.status === 'SUBMITTED') ?? null;
    return {
      ...building,
      latitude: (Number(minLatitude) + Number(maxLatitude)) / 2,
      longitude: (Number(minLongitude) + Number(maxLongitude)) / 2,
      lastAssessment: latest ? { id: latest.id, status: latest.status, updatedAt: latest.updatedAt, mine: latest.authorId === actor.id } : null,
      myLastAssessment: mine ? { id: mine.id, status: mine.status, updatedAt: mine.updatedAt } : null,
      /** Someone's assessment is waiting for review: a new one can be saved as a draft but not submitted. */
      pendingReview: pending ? { id: pending.id, mine: pending.authorId === actor.id, submittedAt: pending.submittedAt } : null,
    };
  }
}

/** The proposed values without inline photo data. */
function summary(changes: Record<string, unknown>) {
  const { photos, geometry, ...rest } = changes ?? {};
  return { ...rest, ...(Array.isArray(photos) ? { photos: photos.length } : {}), ...(geometry ? { geometry: true } : {}) };
}
