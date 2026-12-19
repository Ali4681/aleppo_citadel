/**
 * Exports run in the background: POST starts a job and answers at once; the page polls the job for its progress and
 * downloads the files when it is ready. Jobs live in this process's memory (a restart forgets them); their files are
 * kept in a temporary folder for an hour after they finish. A job is visible only to the person who started it (any
 * other ID answers 404), one job per person runs at a time, and at most two run on the server together.
 */
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import type { Actor } from '../access/access.js';
import { parseBbox } from '../assets/assets.service.js';
import { ExportDataService, type ExportArea, type Layer } from './export-data.js';
import { buildModel } from './model-builder.js';
import { writeGlb, writeGltfZip, writeObjZip } from './model-writers.js';
import { buildOsm } from './osm-writer.js';
import { OSM_LAYERS, type CreateExportDto } from './exports.dto.js';

export type ExportFile = { name: string; bytes: number; type: string };
export type ExportJobView = {
  id: string;
  kind: 'model' | 'osm';
  format: string;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'cancelled';
  /** 0 to 1. */
  progress: number;
  stage: string;
  files: ExportFile[];
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  /** Layers left out and why, record counts and the notice (from the file's placement / header). */
  summary: Record<string, unknown> | null;
};
/** The actor is a copy taken when the job starts: the request is gone by the time the job runs. */
type Job = ExportJobView & { ownerId: string; actor: Actor; dir: string; cancelled: boolean; options: ResolvedOptions };
type ResolvedOptions = {
  kind: 'model' | 'osm';
  format: 'glb' | 'gltf' | 'obj' | 'osm';
  area: ExportArea;
  layers: Layer[];
  resolution: 1 | 2 | 5;
  damageColors: boolean;
  includePending: boolean;
};

export const JOB_TTL_MS = 60 * 60 * 1000;
const MAX_RUNNING = 2;

/**
 * Sizes measured on the whole city (16,016 buildings, GLB, 2026-12-19; MEASURE_EXPORTS=1 in
 * test/flows/exports.flow-spec.ts): buildings only 21.9 / 34.3 / 50.8 MB at 5 / 2 / 1 m; with every layer
 * 42.2 / 54.7 / 71.1 MB. Used to warn before a large export (the 1 m whole city).
 */
export const BYTES_PER_BUILDING: Record<1 | 2 | 5, number> = { 1: 3200, 2: 2150, 5: 1370 };
export const BYTES_PER_SEGMENT = 1000;
export const LARGE_EXPORT_BYTES = 60 * 1000 * 1000;

class Cancelled extends Error {}

/** Local date of Aleppo as YYYY-MM-DD, for file names. */
export const exportDate = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function exportFileName(format: ResolvedOptions['format'], now = new Date()) {
  const base = `aleppo-map-${exportDate(now)}`;
  return format === 'glb' ? `${base}.glb` : format === 'osm' ? `${base}.osm` : `${base}-${format}.zip`;
}

/** The folder with the city models, the mosque and the citadel (frontend/public), or null when it is not there. */
export function mapAssetsDir(): string | null {
  const dir = resolve(process.cwd(), process.env.MAP_ASSETS_DIR ?? '../frontend/public');
  return existsSync(join(dir, 'aleppo-model-2m')) ? dir : null;
}

@Injectable()
export class ExportsService implements OnModuleDestroy {
  private readonly logger = new Logger(ExportsService.name);
  private readonly jobs = new Map<string, Job>();
  private readonly queue: Job[] = [];
  private running = 0;
  private readonly root = join(tmpdir(), 'aleppo-exports');
  private readonly sweeper = setInterval(() => void this.sweep(), 5 * 60 * 1000).unref();

  constructor(private readonly data: ExportDataService) {}

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /** Checks and normalises the request (400 for a combination that does not make sense). */
  resolve(dto: CreateExportDto): ResolvedOptions {
    if (dto.kind === 'osm' && dto.format !== 'osm')
      throw new BadRequestException({ message: 'An OpenStreetMap export is an .osm file.', code: 'EXPORT_FORMAT' });
    if (dto.kind === 'model' && dto.format === 'osm') throw new BadRequestException({ message: 'A 3D model is GLB, glTF or OBJ.', code: 'EXPORT_FORMAT' });
    let area: ExportArea = { kind: 'all' };
    if (dto.area === 'bbox') {
      if (!dto.bbox) throw new BadRequestException({ message: 'The current view needs a bbox.', code: 'EXPORT_BBOX' });
      area = { kind: 'bbox', bbox: parseBbox(dto.bbox) as [number, number, number, number] };
    } else if (dto.area === 'district') {
      if (!dto.district?.trim()) throw new BadRequestException({ message: 'Choose a neighbourhood.', code: 'EXPORT_DISTRICT' });
      area = { kind: 'district', district: dto.district.trim() };
    }
    const layers = [...new Set(dto.layers)].filter((layer) => dto.kind === 'model' || OSM_LAYERS.includes(layer));
    if (!layers.length) throw new BadRequestException({ message: 'Choose at least one kind of content.', code: 'EXPORT_LAYERS' });
    return {
      kind: dto.kind,
      format: dto.format,
      area,
      layers,
      resolution: dto.resolution ?? 2,
      damageColors: dto.damageColors ?? true,
      includePending: Boolean(dto.includePending),
    };
  }

  /** Record counts and the expected size, so the page can warn before a large export. */
  async estimate(actor: Actor, dto: CreateExportDto) {
    const options = this.resolve(dto);
    const counts = await this.data.count(actor, options);
    const bytes =
      options.kind === 'osm'
        ? counts.buildings * 1400 + counts.roads * 1200 + counts.segments * 700 + counts.towers * 600
        : (options.layers.includes('buildings') ? counts.buildings * BYTES_PER_BUILDING[options.resolution] : 0) +
          counts.segments * BYTES_PER_SEGMENT +
          counts.roads * 400 +
          (options.layers.includes('mosque') ? 2_400_000 : 0);
    const factor = options.format === 'obj' ? 2.6 : options.format === 'gltf' ? 0.8 : 1;
    const estimatedBytes = Math.round(bytes * factor);
    return { ...counts, estimatedBytes, large: estimatedBytes >= LARGE_EXPORT_BYTES };
  }

  start(actor: Actor, dto: CreateExportDto): ExportJobView {
    const options = this.resolve(dto);
    const active = [...this.jobs.values()].find((job) => job.ownerId === actor.id && (job.status === 'queued' || job.status === 'running'));
    if (active)
      throw new ConflictException({ message: 'An export of yours is still running. Wait for it or cancel it.', code: 'EXPORT_BUSY', jobId: active.id });
    const id = randomUUID();
    const job: Job = {
      id,
      ownerId: actor.id,
      actor: { ...actor },
      kind: options.kind,
      format: options.format,
      status: 'queued',
      progress: 0,
      stage: 'queued',
      files: [],
      error: null,
      createdAt: new Date().toISOString(),
      finishedAt: null,
      expiresAt: null,
      summary: null,
      dir: join(this.root, id),
      cancelled: false,
      options,
    };
    this.jobs.set(id, job);
    this.queue.push(job);
    this.pump();
    return this.view(job);
  }

  private view(job: Job): ExportJobView {
    const { ownerId: _owner, actor: _actor, dir: _dir, cancelled: _cancelled, options: _options, ...view } = job;
    return { ...view, files: [...view.files] };
  }

  /** The person's own job (404 for anyone else's or an expired one). */
  private own(actor: Actor, id: string): Job {
    const job = this.jobs.get(id);
    if (!job || job.ownerId !== actor.id) throw new NotFoundException({ message: 'No such export.', code: 'EXPORT_NOT_FOUND' });
    return job;
  }

  get(actor: Actor, id: string) {
    return this.view(this.own(actor, id));
  }

  /** A finished file of the person's own job: its path, name and type. */
  file(actor: Actor, id: string, name: string) {
    const job = this.own(actor, id);
    const file = job.status === 'ready' ? job.files.find((f) => f.name === name) : undefined;
    if (!file) throw new NotFoundException({ message: 'No such export file.', code: 'EXPORT_FILE_NOT_FOUND' });
    return { path: join(job.dir, file.name), ...file };
  }

  async cancel(actor: Actor, id: string) {
    const job = this.own(actor, id);
    if (job.status === 'queued' || job.status === 'running') {
      job.cancelled = true;
      if (job.status === 'queued') {
        this.queue.splice(this.queue.indexOf(job), 1);
        this.finish(job, 'cancelled');
      }
    } else {
      this.jobs.delete(id);
      await rm(job.dir, { recursive: true, force: true });
    }
    return { ok: true };
  }

  private pump() {
    while (this.running < MAX_RUNNING && this.queue.length) {
      const job = this.queue.shift()!;
      this.running++;
      void this.run(job).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private finish(job: Job, status: Job['status'], error: string | null = null) {
    job.status = status;
    job.error = error;
    job.finishedAt = new Date().toISOString();
    job.expiresAt = new Date(Date.now() + JOB_TTL_MS).toISOString();
    if (status === 'ready') job.progress = 1;
  }

  private async run(job: Job) {
    const actor = job.actor;
    const report = (progress: number, stage: string) => {
      if (job.cancelled) throw new Cancelled();
      job.progress = Math.max(job.progress, Math.min(0.99, progress));
      job.stage = stage;
    };
    try {
      job.status = 'running';
      report(0.01, 'reading');
      await mkdir(job.dir, { recursive: true });
      const options = job.options;
      const data = await this.data.load(actor, options);
      report(0.05, 'reading');
      const name = exportFileName(options.format);
      const base = name.replace(/(\.glb|\.osm|-(gltf|obj)\.zip)$/, '');
      if (options.kind === 'osm') {
        const doc = buildOsm(data, (done, total) => report(0.05 + 0.75 * (done / Math.max(total, 1)), 'building'));
        const stream = createWriteStream(join(job.dir, name), { encoding: 'utf8' });
        const area =
          options.area.kind === 'district'
            ? `neighbourhood ${options.area.district}`
            : options.area.kind === 'bbox'
              ? `view ${options.area.bbox.join(',')}`
              : 'whole map';
        for (const chunk of doc.chunks({
          generatedAt: new Date().toISOString(),
          description: `Aleppo city assets export (${area}; ${data.pendingApplied ? 'including submitted, not yet approved values' : 'approved values only'}).`,
        })) {
          if (!stream.write(chunk)) await once(stream, 'drain');
          if (job.cancelled) throw new Cancelled();
        }
        stream.end();
        await once(stream, 'finish');
        job.files = [{ name, bytes: (await stat(join(job.dir, name))).size, type: 'application/vnd.openstreetmap.data+xml' }];
        job.summary = { ...doc.stats(), skipped: data.skipped, pendingValues: data.pendingApplied, sampleData: data.segments.length + data.towers.length > 0 };
      } else {
        const { builder, placement } = await buildModel(
          data,
          {
            resolution: options.resolution,
            damageColors: options.damageColors,
            area: options.area,
            assetsDir: mapAssetsDir(),
            thirdPartyModels: process.env.EXPORT_THIRD_PARTY_MODELS === 'true',
            generatedAt: new Date().toISOString(),
          },
          report,
        );
        const bytes =
          options.format === 'glb'
            ? await writeGlb(builder.doc)
            : options.format === 'gltf'
              ? await writeGltfZip(builder.doc, base, placement)
              : writeObjZip(builder.doc, base, placement);
        if (job.cancelled) throw new Cancelled();
        await writeFile(join(job.dir, name), bytes);
        const sidecar = `${base}.placement.json`;
        const placementJson = JSON.stringify(placement, null, 2);
        await writeFile(join(job.dir, sidecar), placementJson);
        job.files = [
          { name, bytes: bytes.byteLength, type: options.format === 'glb' ? 'model/gltf-binary' : 'application/zip' },
          { name: sidecar, bytes: Buffer.byteLength(placementJson), type: 'application/json' },
        ];
        job.summary = { counts: placement.counts, skipped: placement.skipped, pendingValues: placement.pending_values, notice: placement.notice };
      }
      this.finish(job, 'ready');
    } catch (error) {
      if (error instanceof Cancelled || job.cancelled) {
        this.finish(job, 'cancelled');
        await rm(job.dir, { recursive: true, force: true });
      } else {
        this.logger.error(`Export ${job.id} failed: ${error instanceof Error ? error.stack : String(error)}`);
        // Not-found and bad-request errors carry a message for the person; anything else stays generic.
        const message =
          error instanceof NotFoundException || error instanceof BadRequestException ? error.message : 'The export failed. Try again or choose a smaller area.';
        this.finish(job, 'failed', message);
        await rm(job.dir, { recursive: true, force: true });
      }
    }
  }

  /** Drops finished jobs and their files an hour after they finish. */
  async sweep(now = Date.now()) {
    for (const [id, job] of this.jobs)
      if (job.expiresAt && Date.parse(job.expiresAt) <= now) {
        this.jobs.delete(id);
        await rm(job.dir, { recursive: true, force: true });
      }
  }

  /** Waits for a job to finish (tests). */
  async settled(id: string, timeoutMs = 120_000) {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const job = this.jobs.get(id);
      if (!job || !['queued', 'running'].includes(job.status)) return job ? this.view(job) : null;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Export ${id} did not finish in ${timeoutMs} ms`);
  }
}
