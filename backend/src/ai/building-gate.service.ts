import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { roleKeys, type Actor } from '../access/access.js';
import { preprocess } from './ai.service.js';
import { softmax } from './damage-classes.js';

/** models/building_gate/gate_config.json as the API uses it (written by D:\dataset\tools\export_clip_gate.py). */
export type GateConfig = {
  modelVersion: string;
  modelFile: string;
  inputName: string;
  outputName: string;
  inputSize: number;
  resizeShorter: number;
  mean: [number, number, number];
  std: [number, number, number];
  logitScale: number;
  defaultThreshold: number;
  acceptPrompts: string[];
  rejectPrompts: string[];
  /** One L2-normalised text embedding per prompt: accept prompts first, then reject prompts. */
  textEmbeddings: number[][];
};

export type GateReason = 'clip' | 'too_small' | 'blank' | 'too_dark';
export type GateVerdict = {
  accepted: boolean;
  /** Why it was refused; null when accepted. */
  reason: GateReason | null;
  /** Summed probability of the building prompts; null when the model did not run (checks before it, or no model). */
  score: number | null;
  topPrompt: string | null;
  threshold: number;
  modelVersion: string | null;
  /** The model did not run because it is not loaded or failed on this photo: the photo is let through. */
  skipped: boolean;
  width: number | null;
  height: number | null;
};

export type GateSettings = { threshold: number; updatedAt: string | null; updatedBy: string | null };

export const GATE_SETTING_KEY = 'buildingGate';
/**
 * Measured on the dataset's test split (models/building_gate/README.md): at 0.35 about 1 % of building photos are
 * refused and 90–98 % of photos with no building; at 0.5 (the first choice) 1.4–2.8 % of building photos were refused.
 */
export const DEFAULT_GATE_THRESHOLD = 0.35;
export const GATE_THRESHOLD_LIMITS = { min: 0.05, max: 0.95 } as const;

/**
 * Checks before the model, on the upright photo. A real photo of a building never fails them (measured: none of the
 * 300 test photos did; see models/building_gate/README.md). Kept loose on purpose: dark interiors are valid.
 */
export const PRECHECK = {
  /** Shorter side in pixels below which a photo is too small to judge. */
  minSide: 128,
  /** Standard deviation of the 64 × 64 greyscale thumbnail (0–255) below which the photo is one flat colour. */
  minStdDev: 4,
  /** 98th percentile brightness (0–255) below which almost nothing is visible. */
  minBright: 24,
} as const;

type Session = import('onnxruntime-node').InferenceSession;
type Ort = typeof import('onnxruntime-node');

/** Reads gate_config.json (snake_case as the export script writes it, or camelCase). */
export function parseGateConfig(raw: Record<string, unknown>): GateConfig {
  const pick = <T>(...keys: string[]): T | undefined => {
    for (const key of keys) if (raw[key] !== undefined && raw[key] !== null) return raw[key] as T;
    return undefined;
  };
  const modelVersion = pick<string>('model_version', 'modelVersion');
  if (!modelVersion) throw new Error('gate_config.json has no model_version.');
  const acceptPrompts = pick<string[]>('accept_prompts', 'acceptPrompts') ?? [];
  const rejectPrompts = pick<string[]>('reject_prompts', 'rejectPrompts') ?? [];
  const textEmbeddings = pick<number[][]>('text_embeddings', 'textEmbeddings') ?? [];
  if (!acceptPrompts.length || !rejectPrompts.length) throw new Error('gate_config.json needs accept_prompts and reject_prompts.');
  if (textEmbeddings.length !== acceptPrompts.length + rejectPrompts.length)
    throw new Error(`gate_config.json has ${textEmbeddings.length} text embeddings for ${acceptPrompts.length + rejectPrompts.length} prompts.`);
  const dim = textEmbeddings[0]?.length ?? 0;
  if (!dim || textEmbeddings.some((row) => row.length !== dim)) throw new Error('The text embeddings must all have the same length.');
  const logitScale = Number(pick('logit_scale', 'logitScale') ?? 100);
  if (!(logitScale > 0)) throw new Error('logit_scale must be positive.');
  const defaultThreshold = Number(pick('default_threshold', 'defaultThreshold') ?? DEFAULT_GATE_THRESHOLD);
  return {
    modelVersion: String(modelVersion),
    modelFile: pick<string>('model_file', 'modelFile') ?? 'building_gate.onnx',
    inputName: pick<string>('input_name', 'inputName') ?? 'pixel_values',
    outputName: pick<string>('output_name', 'outputName') ?? 'image_embeds',
    inputSize: Number(pick('input_size', 'inputSize') ?? 224),
    resizeShorter: Number(pick('resize_shorter', 'resizeShorter') ?? 224),
    mean: pick<[number, number, number]>('mean') ?? [0.48145466, 0.4578275, 0.40821073],
    std: pick<[number, number, number]>('std') ?? [0.26862954, 0.26130258, 0.27577711],
    logitScale,
    defaultThreshold,
    acceptPrompts,
    rejectPrompts,
    textEmbeddings,
  };
}

/** Zero-shot score of one image embedding: softmax(scale · cos) over every prompt, accept mass and the top prompt. */
export function scoreEmbedding(embedding: ArrayLike<number>, config: Pick<GateConfig, 'logitScale' | 'textEmbeddings' | 'acceptPrompts' | 'rejectPrompts'>) {
  let norm = 0;
  for (let index = 0; index < embedding.length; index += 1) norm += embedding[index] ** 2;
  norm = Math.sqrt(norm) || 1;
  const logits = config.textEmbeddings.map((text) => {
    let dot = 0;
    for (let index = 0; index < text.length; index += 1) dot += text[index] * embedding[index];
    return (config.logitScale * dot) / norm;
  });
  const probabilities = softmax(logits);
  const accepted = config.acceptPrompts.length;
  const score = probabilities.slice(0, accepted).reduce((sum, value) => sum + value, 0);
  const top = probabilities.indexOf(Math.max(...probabilities));
  return { score, probabilities, topPrompt: [...config.acceptPrompts, ...config.rejectPrompts][top] };
}

/** The checks before the model: too small, one flat colour, or too dark to see anything. */
export async function precheck(image: Buffer): Promise<{ reason: GateReason | null; width: number; height: number; stdDev: number; bright: number }> {
  const meta = await sharp(image).rotate().metadata();
  const upright = (meta.orientation ?? 1) >= 5;
  const width = (upright ? meta.height : meta.width) ?? 0,
    height = (upright ? meta.width : meta.height) ?? 0;
  if (Math.min(width, height) < PRECHECK.minSide) return { reason: 'too_small', width, height, stdDev: 0, bright: 0 };
  const { data } = await sharp(image).rotate().resize(64, 64, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
  let sum = 0,
    squares = 0;
  const histogram = new Uint32Array(256);
  for (const value of data) {
    sum += value;
    squares += value * value;
    histogram[value] += 1;
  }
  const mean = sum / data.length;
  const stdDev = Math.sqrt(Math.max(0, squares / data.length - mean * mean));
  let seen = 0,
    bright = 255;
  for (let value = 0; value < 256; value += 1) {
    seen += histogram[value];
    if (seen >= data.length * 0.98) {
      bright = value;
      break;
    }
  }
  const reason: GateReason | null = stdDev < PRECHECK.minStdDev ? 'blank' : bright < PRECHECK.minBright ? 'too_dark' : null;
  return { reason, width, height, stdDev, bright };
}

/** Where the gate files live: AI_GATE_DIR, or models/building_gate under the directory the API is started from. */
export const gateDir = () => resolve(process.cwd(), process.env.AI_GATE_DIR ?? 'models/building_gate');

const round = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * The building gate: refuses assessment photos that do not show a building (a selfie, a car, a screenshot, a blank or
 * dark frame) before they are stored or classified. CLIP ViT-B/32 zero-shot (ONNX image encoder, text embeddings
 * computed once at export), run in-process; images never leave the server. The threshold is a setting (default 0.5).
 *
 * The system keeps working without it: missing or broken model files, or a failed run on one photo, let the photo
 * through with a warning in the log.
 */
@Injectable()
export class BuildingGateService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BuildingGateService.name);
  private session: Session | null = null;
  private ort: Ort | null = null;
  private config: GateConfig | null = null;
  private settings: GateSettings = { threshold: DEFAULT_GATE_THRESHOLD, updatedAt: null, updatedBy: null };

  /** Prisma is optional so scripts can run the gate without a database. */
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async onModuleInit() {
    await this.load();
    await this.loadSettings();
  }

  async onModuleDestroy() {
    await this.session?.release().catch(() => undefined);
  }

  /** (Re)loads the model from gateDir(). Never throws: a problem is logged and every photo is let through. */
  async load() {
    this.session = null;
    this.config = null;
    const dir = gateDir();
    const configPath = resolve(dir, 'gate_config.json');
    if (!existsSync(configPath)) {
      this.logger.warn(`Building gate not found (${configPath} is missing). Photos are not checked for a building; uploads are allowed.`);
      return;
    }
    try {
      const config = parseGateConfig(JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>);
      const modelPath = resolve(dir, config.modelFile);
      if (!existsSync(modelPath)) throw new Error(`${modelPath} is missing.`);
      this.ort = await import('onnxruntime-node');
      const session = await this.ort.InferenceSession.create(modelPath, { graphOptimizationLevel: 'all' });
      if (!session.inputNames.includes(config.inputName))
        throw new Error(`The model has no input "${config.inputName}" (it has ${session.inputNames.join(', ')}).`);
      if (!session.outputNames.includes(config.outputName))
        throw new Error(`The model has no output "${config.outputName}" (it has ${session.outputNames.join(', ')}).`);
      const output = await session.run({
        [config.inputName]: new this.ort.Tensor('float32', new Float32Array(3 * config.inputSize ** 2), [1, 3, config.inputSize, config.inputSize]),
      });
      if (output[config.outputName].data.length !== config.textEmbeddings[0].length)
        throw new Error(`The model gives ${output[config.outputName].data.length} values for ${config.textEmbeddings[0].length}-value text embeddings.`);
      this.session = session;
      this.config = config;
      this.logger.log(`Building gate ${config.modelVersion} loaded (${config.acceptPrompts.length} building / ${config.rejectPrompts.length} other prompts).`);
    } catch (error) {
      this.session = null;
      this.config = null;
      this.logger.warn(`Building gate could not be loaded: ${error instanceof Error ? error.message : String(error)} Uploads are allowed without the check.`);
    }
  }

  get available() {
    return this.session !== null;
  }
  get threshold() {
    return this.settings.threshold;
  }
  get modelVersion() {
    return this.config?.modelVersion ?? null;
  }

  /** For scripts and tests: use this threshold without the database. */
  setThreshold(value: number) {
    this.settings = { ...this.settings, threshold: value };
  }

  status() {
    return { available: this.available, threshold: this.threshold };
  }

  /** The gate as Settings shows it. */
  details() {
    return {
      available: this.available,
      threshold: this.threshold,
      defaultThreshold: this.config?.defaultThreshold ?? DEFAULT_GATE_THRESHOLD,
      limits: GATE_THRESHOLD_LIMITS,
      modelVersion: this.modelVersion,
      acceptPrompts: this.config?.acceptPrompts ?? [],
      rejectPrompts: this.config?.rejectPrompts ?? [],
      updatedAt: this.settings.updatedAt,
      updatedBy: this.settings.updatedBy,
    };
  }

  async loadSettings() {
    if (!this.prisma) return;
    try {
      const stored = (await this.prisma.setting.findUnique({ where: { key: GATE_SETTING_KEY } }))?.value as Partial<GateSettings> | undefined;
      const threshold = Number(stored?.threshold);
      this.settings = {
        threshold:
          Number.isFinite(threshold) && threshold >= GATE_THRESHOLD_LIMITS.min && threshold <= GATE_THRESHOLD_LIMITS.max
            ? threshold
            : (this.config?.defaultThreshold ?? DEFAULT_GATE_THRESHOLD),
        updatedAt: stored?.updatedAt ?? null,
        updatedBy: stored?.updatedBy ?? null,
      };
    } catch (error) {
      this.logger.warn(
        `Could not read the building gate threshold, using ${this.settings.threshold}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** Validated, stored, written to the change log; applies to the next upload. */
  async saveThreshold(value: unknown, actor: Actor, context: { ipAddress?: string; userAgent?: string }) {
    const threshold = typeof value === 'number' ? value : Number.NaN;
    if (!Number.isFinite(threshold) || threshold < GATE_THRESHOLD_LIMITS.min || threshold > GATE_THRESHOLD_LIMITS.max) {
      throw new BadRequestException({
        message: `The threshold must be between ${GATE_THRESHOLD_LIMITS.min} and ${GATE_THRESHOLD_LIMITS.max}.`,
        code: 'GATE_THRESHOLD_INVALID',
        fields: ['threshold'],
      });
    }
    if (!this.prisma) throw new Error('No database.');
    const before = this.settings;
    const after: GateSettings = { threshold: Math.round(threshold * 100) / 100, updatedAt: new Date().toISOString(), updatedBy: actor.name || actor.email };
    const json = (value: GateSettings) => value as unknown as Prisma.InputJsonValue;
    await this.prisma.$transaction(async (tx) => {
      await tx.setting.upsert({ where: { key: GATE_SETTING_KEY }, create: { key: GATE_SETTING_KEY, value: json(after) }, update: { value: json(after) } });
      await tx.auditEvent.create({
        data: {
          action: 'UPDATE',
          entityType: 'building_gate_config',
          actor: actor.email,
          actorId: actor.id,
          actorRole: roleKeys(actor),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
          before: json(before),
          after: json(after),
        },
      });
    });
    this.settings = after;
    return this.details();
  }

  /** The zero-shot score alone (null when the model is not loaded). Throws if the run fails. */
  async score(image: Buffer) {
    const session = this.session,
      config = this.config,
      ort = this.ort;
    if (!session || !config || !ort) return null;
    const { tensor } = await preprocess(image, config, { kernel: 'cubic', floor: true });
    const output = await session.run({ [config.inputName]: new ort.Tensor('float32', tensor, [1, 3, config.inputSize, config.inputSize]) });
    return scoreEmbedding(output[config.outputName].data as Float32Array, config);
  }

  /** Whether a photo (upright, as it would be stored) shows a building. Never throws for a readable image. */
  async check(image: Buffer): Promise<GateVerdict> {
    const threshold = this.threshold,
      modelVersion = this.modelVersion;
    const base = { threshold, modelVersion, score: null, topPrompt: null, skipped: false };
    // Without the model files nothing is checked (not even the checks below): uploads work as before the gate.
    if (!this.available) return { ...base, accepted: true, reason: null, skipped: true, width: null, height: null };
    const pre = await precheck(image);
    if (pre.reason) return { ...base, accepted: false, reason: pre.reason, width: pre.width, height: pre.height };
    try {
      const result = await this.score(image);
      if (!result) return { ...base, accepted: true, reason: null, skipped: true, width: pre.width, height: pre.height };
      const accepted = result.score >= threshold;
      return {
        ...base,
        accepted,
        reason: accepted ? null : 'clip',
        score: round(result.score),
        topPrompt: result.topPrompt,
        width: pre.width,
        height: pre.height,
      };
    } catch (error) {
      this.logger.warn(`Building gate failed on a photo, letting it through: ${error instanceof Error ? error.message : String(error)}`);
      return { ...base, accepted: true, reason: null, skipped: true, width: pre.width, height: pre.height };
    }
  }

  /** Logs a refused upload (who, when, score, why). Never the image. A failure to log never changes the answer. */
  async recordRejection(verdict: GateVerdict, actor: Actor, assessmentId: string) {
    if (!this.prisma) return;
    try {
      await this.prisma.photoGateRejection.create({
        data: {
          userId: actor.id,
          userEmail: actor.email,
          userName: actor.name || null,
          assessmentId,
          reason: verdict.reason ?? 'clip',
          score: verdict.score,
          threshold: verdict.threshold,
          topPrompt: verdict.topPrompt,
          modelVersion: verdict.modelVersion,
          width: verdict.width,
          height: verdict.height,
        },
      });
    } catch (error) {
      this.logger.error(`Could not log a refused photo: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.logger.log(
      `Photo refused by the building gate: ${verdict.reason}${verdict.score != null ? ` (score ${verdict.score} < ${verdict.threshold}, top "${verdict.topPrompt}")` : ''} for ${actor.email}, assessment ${assessmentId}.`,
    );
  }

  async rejections(query: { page: number; limit: number }) {
    if (!this.prisma) return { data: [], meta: { page: 1, limit: query.limit, total: 0, pages: 0 } };
    const where: Prisma.PhotoGateRejectionWhereInput = {};
    const [data, total] = await Promise.all([
      this.prisma.photoGateRejection.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.photoGateRejection.count({ where }),
    ]);
    return { data, meta: { page: query.page, limit: query.limit, total, pages: Math.ceil(total / query.limit) } };
  }
}
