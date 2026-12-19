import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { DAMAGE_CLASSES, DEFAULT_CONFIDENCE_THRESHOLD, softmax } from './damage-classes.js';

/**
 * models/damage/model_config.json as the API uses it (see models/damage/README.md). The file is written by
 * D:\dataset\tools\export_server_model.py in snake_case; camelCase keys are accepted too.
 */
export type ModelConfig = {
  modelVersion: string;
  modelFile: string;
  classes: string[];
  inputSize: number;
  /** The shorter side is resized to this before the centre crop (training's eval transform: inputSize × 1.14). */
  resizeShorter: number;
  mean: [number, number, number];
  std: [number, number, number];
  layout: 'NCHW';
  dtype: 'float32';
  inputName: string;
  outputs: { logits: string; cam: string };
  /** Below this top-class probability the app shows "Needs engineer judgement" and pre-selects nothing. */
  confidenceThreshold: number;
  /** The model's measured test results, shown as-is in Settings and the dashboard. */
  metrics: Record<string, unknown> | null;
};

export type Classification = {
  label: string;
  confidence: number;
  probabilities: Record<string, number>;
  modelVersion: string;
  /** The class activation overlay as a PNG of the photo's pixel size, when the model has a cam output. */
  heatmap: Buffer | null;
};

type Session = import('onnxruntime-node').InferenceSession;
type Ort = typeof import('onnxruntime-node');

const DEFAULTS: Omit<ModelConfig, 'modelVersion'> = {
  modelFile: 'damage.onnx',
  classes: [...DAMAGE_CLASSES],
  inputSize: 224,
  resizeShorter: 255,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
  layout: 'NCHW',
  dtype: 'float32',
  inputName: 'input',
  outputs: { logits: 'logits', cam: 'cam' },
  confidenceThreshold: DEFAULT_CONFIDENCE_THRESHOLD,
  metrics: null,
};

/** Reads model_config.json (snake_case as the export script writes it, or camelCase) into ModelConfig. */
export function parseModelConfig(raw: Record<string, unknown>): ModelConfig {
  const pick = <T>(...keys: string[]): T | undefined => {
    for (const key of keys) if (raw[key] !== undefined && raw[key] !== null) return raw[key] as T;
    return undefined;
  };
  const outputs = pick<Record<string, string | undefined> | (string | undefined)[]>('output_names', 'outputs');
  const names: { logits?: string; cam?: string } = Array.isArray(outputs) ? { logits: outputs[0], cam: outputs[1] } : (outputs ?? {});
  const modelVersion = pick<string>('model_version', 'modelVersion');
  if (!modelVersion) throw new Error('model_config.json has no model_version.');
  const threshold = Number(pick('confidence_threshold', 'confidenceThreshold') ?? DEFAULT_CONFIDENCE_THRESHOLD);
  if (!(threshold > 0 && threshold <= 1)) throw new Error('confidence_threshold must be between 0 and 1.');
  return {
    modelVersion: String(modelVersion),
    modelFile: pick<string>('model_file', 'modelFile') ?? DEFAULTS.modelFile,
    classes: pick<string[]>('classes') ?? DEFAULTS.classes,
    inputSize: Number(pick('input_size', 'inputSize') ?? DEFAULTS.inputSize),
    resizeShorter: Number(pick('resize_shorter', 'resizeShorter') ?? DEFAULTS.resizeShorter),
    mean: pick<[number, number, number]>('mean') ?? DEFAULTS.mean,
    std: pick<[number, number, number]>('std') ?? DEFAULTS.std,
    layout: pick<'NCHW'>('layout') ?? 'NCHW',
    dtype: pick<'float32'>('dtype') ?? 'float32',
    inputName: pick<string>('input_name', 'inputName') ?? DEFAULTS.inputName,
    outputs: { logits: names.logits ?? 'logits', cam: names.cam ?? 'cam' },
    confidenceThreshold: threshold,
    metrics: pick<Record<string, unknown>>('test_metrics', 'metrics') ?? null,
  };
}
/**
 * Overlay colour (the damage scale's step 3), its strongest opacity, the activation below which nothing is drawn and
 * the curve (gamma < 1 lifts the middle of the map). The first rendering (alpha = 0.6 × the linear ramp above 0.2)
 * drew only 2–6 % of a photo above 40 % opacity: a faint glow that engineers read as "no heatmap".
 */
const HEAT_RGB = [204, 47, 42] as const;
const HEAT_MAX_ALPHA = 0.8;
const HEAT_FLOOR = 0.1;
const HEAT_GAMMA = 0.6;
/** The long side the overlay is drawn and feathered at before it is scaled to the photo. */
const HEAT_WORK = 320;

/** Where the model files live: AI_MODEL_DIR, or models/damage under the directory the API is started from. */
export const modelDir = () => resolve(process.cwd(), process.env.AI_MODEL_DIR ?? 'models/damage');

/**
 * The damage classifier (EfficientNet-B0, ONNX, run in-process with onnxruntime-node; images never leave the server).
 * The model is loaded once at startup. Missing or broken files leave the service "unavailable": uploads are stored
 * without a result and everything else keeps working. Preprocessing matches the training eval transform: EXIF
 * orientation, shorter side to resizeShorter, centre crop inputSize, ImageNet normalisation, NCHW float32. The served
 * model is FP32 (damage.onnx): the INT8 export lost about 10 macro-F1 points in testing.
 */
@Injectable()
export class AiService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiService.name);
  private session: Session | null = null;
  private ort: Ort | null = null;
  private config: ModelConfig | null = null;
  private hasCam = false;

  async onModuleInit() {
    await this.load();
  }

  async onModuleDestroy() {
    await this.session?.release().catch(() => undefined);
  }

  /** (Re)loads the model from modelDir(). Never throws: a problem is logged and the service runs unavailable. */
  async load() {
    this.session = null;
    this.config = null;
    this.hasCam = false;
    const dir = modelDir();
    const configPath = resolve(dir, 'model_config.json');
    if (!existsSync(configPath)) {
      this.logger.warn(`Damage model not found (${configPath} is missing). AI suggestions are off; assessments work in manual mode.`);
      return;
    }
    try {
      const config = parseModelConfig(JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>);
      if (config.layout !== 'NCHW' || config.dtype !== 'float32') throw new Error('Only NCHW float32 input is supported.');
      if (config.mean.length !== 3 || config.std.length !== 3) throw new Error('mean and std need three values (RGB).');
      if (config.resizeShorter < config.inputSize) throw new Error('resizeShorter must be at least inputSize.');
      const modelPath = resolve(dir, config.modelFile);
      if (!existsSync(modelPath)) throw new Error(`${modelPath} is missing.`);
      this.ort = await import('onnxruntime-node');
      const session = await this.ort.InferenceSession.create(modelPath, { graphOptimizationLevel: 'all' });
      if (!session.inputNames.includes(config.inputName))
        throw new Error(`The model has no input "${config.inputName}" (it has ${session.inputNames.join(', ')}).`);
      if (!session.outputNames.includes(config.outputs.logits))
        throw new Error(`The model has no output "${config.outputs.logits}" (it has ${session.outputNames.join(', ')}).`);
      this.session = session;
      this.config = config;
      this.hasCam = session.outputNames.includes(config.outputs.cam);
      // One warm-up run, so the first engineer does not wait for kernel setup, and a check of the output size.
      const output = await session.run({
        [config.inputName]: new this.ort.Tensor('float32', new Float32Array(3 * config.inputSize ** 2), [1, 3, config.inputSize, config.inputSize]),
      });
      if (output[config.outputs.logits].data.length !== config.classes.length)
        throw new Error(`The model gives ${output[config.outputs.logits].data.length} logits for ${config.classes.length} classes.`);
      this.logger.log(`Damage model ${config.modelVersion} loaded (${config.classes.join(' / ')}${this.hasCam ? ', with heatmaps' : ', no heatmap output'}).`);
    } catch (error) {
      this.session = null;
      this.config = null;
      this.hasCam = false;
      this.logger.warn(`Damage model could not be loaded: ${error instanceof Error ? error.message : String(error)} AI suggestions are off.`);
    }
  }

  status() {
    return {
      available: this.session !== null,
      modelVersion: this.config?.modelVersion ?? null,
      classes: this.config?.classes ?? [...DAMAGE_CLASSES],
      confidenceThreshold: this.threshold,
      heatmap: this.hasCam,
      metrics: this.config?.metrics ?? null,
    };
  }

  /** The confidence gate from model_config.json (also used for photos classified earlier). */
  get threshold() {
    return this.config?.confidenceThreshold ?? DEFAULT_CONFIDENCE_THRESHOLD;
  }

  get available() {
    return this.session !== null;
  }

  /** Classifies one stored photo (already upright JPEG). Null when the model is unavailable or the run fails. */
  async classify(image: Buffer): Promise<Classification | null> {
    const session = this.session,
      config = this.config,
      ort = this.ort;
    if (!session || !config || !ort) return null;
    try {
      const { tensor, crop, width, height } = await preprocess(image, config);
      const output = await session.run({ [config.inputName]: new ort.Tensor('float32', tensor, [1, 3, config.inputSize, config.inputSize]) });
      const probabilities = softmax(output[config.outputs.logits].data as Float32Array);
      const best = probabilities.indexOf(Math.max(...probabilities));
      const camOutput = this.hasCam ? output[config.outputs.cam] : undefined;
      const heatmap = camOutput ? await renderHeatmap(camOutput.data as Float32Array, camOutput.dims as number[], best, crop, width, height) : null;
      return {
        label: config.classes[best],
        confidence: round(probabilities[best]),
        probabilities: Object.fromEntries(config.classes.map((name, index) => [name, round(probabilities[index])])),
        modelVersion: config.modelVersion,
        heatmap,
      };
    } catch (error) {
      this.logger.warn(`Damage classification failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}

const round = (value: number) => Math.round(value * 10_000) / 10_000;

type Crop = { left: number; top: number; size: number };

/**
 * Resize the shorter side, centre-crop and normalise. `crop` is the crop box in the original photo's pixels. The
 * damage model was trained with bilinear resizing and rounded sizes (torchvision). CLIP (the building gate) matches
 * Hugging Face's CLIPProcessor: bicubic, and the long side and the crop offset rounded down (`floor`).
 */
export async function preprocess(
  image: Buffer,
  config: Pick<ModelConfig, 'inputSize' | 'resizeShorter' | 'mean' | 'std'>,
  options: { kernel?: 'linear' | 'cubic'; floor?: boolean } = {},
) {
  const kernel = options.kernel ?? 'linear',
    fit = options.floor ? Math.floor : Math.round;
  const meta = await sharp(image).rotate().metadata();
  const upright = (meta.orientation ?? 1) >= 5;
  const width = (upright ? meta.height : meta.width) ?? 0,
    height = (upright ? meta.width : meta.height) ?? 0;
  if (!width || !height) throw new Error('Unreadable image.');
  const scale = config.resizeShorter / Math.min(width, height);
  const resizedW = Math.max(config.resizeShorter, fit(width * scale)),
    resizedH = Math.max(config.resizeShorter, fit(height * scale));
  const left = fit((resizedW - config.inputSize) / 2),
    top = fit((resizedH - config.inputSize) / 2);
  const { data } = await sharp(image)
    .rotate()
    .resize(resizedW, resizedH, { fit: 'fill', kernel })
    .extract({ left, top, width: config.inputSize, height: config.inputSize })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const plane = config.inputSize * config.inputSize;
  const tensor = new Float32Array(3 * plane);
  for (let index = 0; index < plane; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      tensor[channel * plane + index] = (data[index * 3 + channel] / 255 - config.mean[channel]) / config.std[channel];
    }
  }
  return { tensor, width, height, crop: { left: left / scale, top: top / scale, size: config.inputSize / scale } satisfies Crop };
}

/**
 * The class activation map of the predicted class as a red, semi-transparent PNG the size of the photo, placed over
 * the centre crop the model saw (outside it the overlay is transparent). Accepts [N,C,H,W], [N,H,W] or [H,W].
 */
export async function renderHeatmap(cam: Float32Array, dims: number[], classIndex: number, crop: Crop, width: number, height: number) {
  const mapH = dims[dims.length - 2],
    mapW = dims[dims.length - 1];
  const channels = dims.length === 4 ? dims[1] : 1;
  const offset = (channels > 1 ? Math.min(classIndex, channels - 1) : 0) * mapH * mapW;
  const values = cam.subarray(offset, offset + mapH * mapW);
  let max = 0;
  for (const value of values) if (value > max) max = value;
  const rgba = Buffer.alloc(mapH * mapW * 4);
  for (let index = 0; index < values.length; index += 1) {
    const v = max > 0 ? Math.max(0, values[index]) / max : 0;
    const strength = Math.min(1, Math.max(0, (v - HEAT_FLOOR) / (1 - HEAT_FLOOR))) ** HEAT_GAMMA;
    rgba[index * 4] = HEAT_RGB[0];
    rgba[index * 4 + 1] = HEAT_RGB[1];
    rgba[index * 4 + 2] = HEAT_RGB[2];
    rgba[index * 4 + 3] = Math.round(strength * HEAT_MAX_ALPHA * 255);
  }
  // Drawn small (long side HEAT_WORK px), feathered with a blur so the crop's edges do not show as hard rectangles,
  // then scaled to the photo's size with a smooth kernel: the same pixel size as the photo, so it lines up exactly.
  const scale = Math.min(1, HEAT_WORK / Math.max(width, height));
  const smallW = Math.max(1, Math.round(width * scale)),
    smallH = Math.max(1, Math.round(height * scale));
  const left = Math.max(0, Math.round(crop.left * scale)),
    top = Math.max(0, Math.round(crop.top * scale));
  const size = Math.max(1, Math.min(Math.round(crop.size * scale), smallW - left, smallH - top));
  const patch = await sharp(rgba, { raw: { width: mapW, height: mapH, channels: 4 } })
    .resize(size, size, { fit: 'fill', kernel: 'cubic' })
    .png()
    .toBuffer();
  const canvas = await sharp({ create: { width: smallW, height: smallH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: patch, left, top }])
    .raw()
    .toBuffer();
  const feathered = await sharp(canvas, { raw: { width: smallW, height: smallH, channels: 4 } })
    .blur(Math.max(0.8, size * 0.05))
    .raw()
    .toBuffer();
  // The blur also averages the colour channels with the transparent black around the crop: put the colour back.
  for (let index = 0; index < feathered.length; index += 4) {
    feathered[index] = HEAT_RGB[0];
    feathered[index + 1] = HEAT_RGB[1];
    feathered[index + 2] = HEAT_RGB[2];
  }
  return sharp(feathered, { raw: { width: smallW, height: smallH, channels: 4 } })
    .resize(width, height, { fit: 'fill', kernel: 'cubic' })
    .png({ compressionLevel: 9, palette: true })
    .toBuffer();
}
