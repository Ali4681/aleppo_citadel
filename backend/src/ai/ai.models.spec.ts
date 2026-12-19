/**
 * The model services with model files (or without them):
 *   - placeholder configs (test/fixtures/models, tests only) whose .onnx files do not exist: both services start
 *     unavailable, never throw, and the gate lets photos through unchecked (manual mode);
 *   - the real damage model (backend/models/damage, committed) on the fixture photos: skipped with a message when
 *     damage.onnx is missing.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { AiService } from './ai.service.js';
import { BuildingGateService } from './building-gate.service.js';

const FIXTURES = resolve(import.meta.dirname, '../../test/fixtures');
const REAL_DAMAGE = resolve(import.meta.dirname, '../../models/damage');
const haveDamageModel = existsSync(resolve(REAL_DAMAGE, 'damage.onnx')) && existsSync(resolve(REAL_DAMAGE, 'model_config.json'));
if (!haveDamageModel) console.warn('[ai.models.spec] backend/models/damage/damage.onnx is missing: the real damage model test is skipped.');

describe('model services with placeholder configs and no model files', () => {
  const saved = { model: process.env.AI_MODEL_DIR, gate: process.env.AI_GATE_DIR };
  afterAll(() => {
    process.env.AI_MODEL_DIR = saved.model;
    process.env.AI_GATE_DIR = saved.gate;
  });

  it('the damage service starts unavailable and classifies nothing', async () => {
    process.env.AI_MODEL_DIR = resolve(FIXTURES, 'models/damage');
    const ai = new AiService();
    await ai.load();
    expect(ai.available).toBe(false);
    expect(ai.status()).toMatchObject({ available: false, modelVersion: null, confidenceThreshold: 0.8 });
    expect(await ai.classify(readFileSync(resolve(FIXTURES, 'photos/building-severe-1.jpg')))).toBeNull();
  });

  it('the building gate starts unavailable and lets every photo through, marked as skipped', async () => {
    process.env.AI_GATE_DIR = resolve(FIXTURES, 'models/building_gate');
    const gate = new BuildingGateService();
    await gate.load();
    expect(gate.available).toBe(false);
    expect(await gate.check(readFileSync(resolve(FIXTURES, 'photos/sky-not-building.jpg')))).toMatchObject({ accepted: true, skipped: true });
  });
});

describe.skipIf(!haveDamageModel)('the real damage model on the fixture photos', () => {
  it('classifies every building photo into one of the three classes, with probabilities summing to 1 and a heatmap', async () => {
    process.env.AI_MODEL_DIR = REAL_DAMAGE;
    const ai = new AiService();
    await ai.load();
    expect(ai.available).toBe(true);
    for (const name of readdirSync(resolve(FIXTURES, 'photos')).filter((file) => file.startsWith('building-'))) {
      const result = (await ai.classify(readFileSync(resolve(FIXTURES, 'photos', name))))!;
      expect(['intact', 'partial', 'severe']).toContain(result.label);
      expect(Object.values(result.probabilities).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
      expect(result.heatmap?.subarray(1, 4).toString()).toBe('PNG');
    }
    await ai.onModuleDestroy();
  }, 60_000);
});
