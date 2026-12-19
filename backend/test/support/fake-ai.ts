/**
 * Stand-ins for the two models, behind the real services' interfaces, so tests are deterministic and run without
 * backend/models/*.onnx (CI has neither the 336 MB building gate nor, necessarily, the damage model).
 *
 * FakeAiService: fixed logits (FAKE_LOGITS: severe, confidence ≈ 0.82, above the 0.8 gate) and a fixed 7×7 class
 *   activation map rendered by the real renderHeatmap, so the heatmap path (PNG stored, signed link) is exercised.
 * FakeBuildingGateService: the real service (threshold setting, rejection log, the real precheck that refuses blank
 *   and too-small images), with the CLIP score replaced by a sharpness rule: an image with edges (sharp's Laplacian
 *   sharpness ≥ 2, every fixture photo of a building) scores 0.9, a smooth picture (fixtures/photos/sky-not-building.jpg)
 *   scores 0.1.
 */
import sharp from 'sharp';
import { AiService, renderHeatmap, type Classification } from '../../src/ai/ai.service.js';
import { BuildingGateService } from '../../src/ai/building-gate.service.js';
import { DAMAGE_CLASSES, softmax } from '../../src/ai/damage-classes.js';

export const FAKE_MODEL_VERSION = 'fake-damage-model-test';
export const FAKE_GATE_VERSION = 'fake-building-gate-test';
export const FAKE_LOGITS = [0.2, 0.5, 2.5];

export class FakeAiService extends AiService {
  override async onModuleInit() {}
  override async load() {}
  override get available() {
    return true;
  }
  override get threshold() {
    return 0.8;
  }
  override status() {
    return { available: true, modelVersion: FAKE_MODEL_VERSION, classes: [...DAMAGE_CLASSES], confidenceThreshold: 0.8, heatmap: true, metrics: null };
  }
  override async classify(image: Buffer): Promise<Classification | null> {
    const meta = await sharp(image).metadata();
    const width = meta.width ?? 1,
      height = meta.height ?? 1;
    const probabilities = softmax(FAKE_LOGITS);
    const best = probabilities.indexOf(Math.max(...probabilities));
    const cam = new Float32Array(3 * 7 * 7).map((_, index) => (index % 7) / 6);
    const size = Math.min(width, height);
    const heatmap = await renderHeatmap(cam, [1, 3, 7, 7], best, { left: (width - size) / 2, top: (height - size) / 2, size }, width, height);
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    return {
      label: DAMAGE_CLASSES[best],
      confidence: round(probabilities[best]),
      probabilities: Object.fromEntries(DAMAGE_CLASSES.map((name, index) => [name, round(probabilities[index])])),
      modelVersion: FAKE_MODEL_VERSION,
      heatmap,
    };
  }
}

export class FakeBuildingGateService extends BuildingGateService {
  override async load() {}
  override get available() {
    return true;
  }
  override get modelVersion() {
    return FAKE_GATE_VERSION;
  }
  override async score(image: Buffer) {
    const { sharpness } = await sharp(image).stats();
    return sharpness >= 2
      ? { score: 0.9, probabilities: [0.9, 0.1], topPrompt: 'a photo of a damaged building' }
      : { score: 0.1, probabilities: [0.1, 0.9], topPrompt: 'a photo of the sky' };
  }
}
