import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { UnprocessableEntityException } from '@nestjs/common';
import sharp from 'sharp';
import { BuildingGateService, DEFAULT_GATE_THRESHOLD, gateDir, parseGateConfig, precheck, scoreEmbedding, type GateVerdict } from './building-gate.service.js';
import { AssessmentPhotosService } from '../assessments/assessment-photos.service.js';
import type { AiService } from './ai.service.js';
import type { PhotoStorageService } from './photo-storage.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { Actor } from '../access/access.js';

const photo = (width: number, height: number, make: (x: number, y: number) => [number, number, number]) => {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(make(x, y), (y * width + x) * 3);
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
};
/** A busy, mid-bright picture (bricks): passes the checks before the model. */
const bricks = () => photo(640, 480, (x, y) => ((Math.floor(y / 24) + Math.floor(x / 48)) % 2 ? [170, 120, 90] : [90, 80, 70]));

describe('building gate: scoring', () => {
  const config = {
    logitScale: 100,
    acceptPrompts: ['a building', 'rubble'],
    rejectPrompts: ['a selfie'],
    textEmbeddings: [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
  };

  it('scores the summed probability of the building prompts over a softmax of every prompt', () => {
    const building = scoreEmbedding([1, 0, 0], config);
    expect(building.score).toBeGreaterThan(0.99);
    expect(building.topPrompt).toBe('a building');
    const selfie = scoreEmbedding([0, 0, 1], config);
    expect(selfie.score).toBeLessThan(0.01);
    expect(selfie.topPrompt).toBe('a selfie');
    // Halfway between a building prompt and the selfie prompt: the two classes share the mass; embeddings need not be normalised.
    const between = scoreEmbedding([2, 0, 2], config);
    expect(between.probabilities.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
    expect(between.score).toBeCloseTo(0.5, 2);
  });

  it('reads the snake_case gate_config.json written by the export script and refuses broken ones', () => {
    const parsed = parseGateConfig({
      model_version: 'gate-v1',
      accept_prompts: ['a'],
      reject_prompts: ['b'],
      text_embeddings: [
        [1, 0],
        [0, 1],
      ],
      logit_scale: 100,
      default_threshold: 0.35,
    });
    expect(parsed).toMatchObject({
      modelVersion: 'gate-v1',
      modelFile: 'building_gate.onnx',
      inputName: 'pixel_values',
      outputName: 'image_embeds',
      inputSize: 224,
      resizeShorter: 224,
      defaultThreshold: 0.35,
    });
    expect(parsed.mean).toEqual([0.48145466, 0.4578275, 0.40821073]);
    expect(() => parseGateConfig({ accept_prompts: ['a'], reject_prompts: ['b'], text_embeddings: [[1], [0]] })).toThrow(/model_version/);
    expect(() => parseGateConfig({ model_version: 'v', accept_prompts: ['a'], reject_prompts: ['b'], text_embeddings: [[1, 0]] })).toThrow(/2 prompts/);
  });
});

describe('building gate: checks before the model', () => {
  it('refuses a tiny photo, a flat colour and a black frame, and passes a busy photo and a dim room', async () => {
    expect((await precheck(await photo(100, 80, () => [120, 100, 80]))).reason).toBe('too_small');
    expect((await precheck(await photo(800, 600, () => [255, 255, 255]))).reason).toBe('blank');
    expect((await precheck(await photo(800, 600, (x, y) => [(x * 7 + y * 3) % 9, (x + y) % 9, (x * y) % 9]))).reason).toBe('blank');
    expect((await precheck(await photo(800, 600, (x, y) => ((Math.floor(x / 80) + Math.floor(y / 80)) % 2 ? [18, 16, 14] : [2, 2, 2])))).reason).toBe(
      'too_dark',
    );
    expect((await precheck(await bricks())).reason).toBeNull();
    // A dark interior with a lit doorway is a real photo, not "too dark".
    expect((await precheck(await photo(800, 600, (x, y) => (x > 600 && y < 300 ? [200, 190, 170] : [25 + (x % 30), 20 + (y % 25), 18])))).reason).toBeNull();
  });
});

describe('building gate: without the model files', () => {
  const previous = process.env.AI_GATE_DIR;
  beforeAll(() => {
    process.env.AI_GATE_DIR = 'models/__missing_gate__';
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.AI_GATE_DIR;
    else process.env.AI_GATE_DIR = previous;
  });

  it('warns and lets every photo through, even a blank one', async () => {
    const gate = new BuildingGateService();
    await gate.load();
    expect(gate.status()).toEqual({ available: false, threshold: DEFAULT_GATE_THRESHOLD });
    const verdict = await gate.check(await photo(800, 600, () => [255, 255, 255]));
    expect(verdict).toMatchObject({ accepted: true, skipped: true, reason: null, score: null });
  });
});

describe('building gate: threshold setting', () => {
  const admin = { id: '7f0e6c1a-0000-4000-8000-000000000001', email: 'admin@example.org', name: 'Admin', roles: [{ key: 'admin' }] } as unknown as Actor;

  it('stores a valid threshold with a change-log entry and refuses one out of range', async () => {
    const settings = new Map<string, unknown>();
    const audit: unknown[] = [];
    const prisma = {
      setting: {
        findUnique: async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null),
        upsert: async ({ create }: { create: { key: string; value: unknown } }) => {
          settings.set(create.key, create.value);
        },
      },
      auditEvent: {
        create: async ({ data }: { data: unknown }) => {
          audit.push(data);
        },
      },
    } as Record<string, unknown>;
    prisma.$transaction = async (work: (tx: unknown) => Promise<unknown>) => work(prisma);
    const gate = new BuildingGateService(prisma as unknown as PrismaService);
    await gate.loadSettings();
    expect(gate.threshold).toBe(DEFAULT_GATE_THRESHOLD);
    await expect(gate.saveThreshold(0.99, admin, {})).rejects.toMatchObject({ response: { code: 'GATE_THRESHOLD_INVALID' } });
    await expect(gate.saveThreshold('0.4', admin, {})).rejects.toMatchObject({ response: { code: 'GATE_THRESHOLD_INVALID' } });
    const saved = await gate.saveThreshold(0.42, admin, { ipAddress: '10.0.0.1' });
    expect(saved).toMatchObject({ threshold: 0.42, updatedBy: 'Admin' });
    expect(audit).toEqual([
      expect.objectContaining({
        entityType: 'building_gate_config',
        actorId: admin.id,
        before: expect.objectContaining({ threshold: DEFAULT_GATE_THRESHOLD }),
        after: expect.objectContaining({ threshold: 0.42 }),
      }),
    ]);
    const reloaded = new BuildingGateService(prisma as unknown as PrismaService);
    await reloaded.loadSettings();
    expect(reloaded.threshold).toBe(0.42);
  });
});

describe('photo upload with the building gate', () => {
  const engineer = {
    id: '7f0e6c1a-0000-4000-8000-000000000002',
    email: 'eng@example.org',
    name: 'Engineer',
    allAreas: true,
    districts: [],
    roles: [{ key: 'engineer' }],
  } as unknown as Actor;
  const assessmentId = '7f0e6c1a-0000-4000-8000-0000000000aa';
  const setup = (verdict: Partial<GateVerdict>) => {
    const prisma = {
      assessment: { findUnique: async () => ({ id: assessmentId, authorId: engineer.id, status: 'DRAFT', district: null }) },
      assessmentPhoto: {
        findUnique: async () => null,
        count: async () => 0,
        create: vi.fn(async () => {
          throw new Error('stored');
        }),
      },
    };
    const storage = { save: vi.fn(async (path: string) => path), remove: vi.fn() };
    const ai = { classify: vi.fn(async () => null), threshold: 0.8 };
    const full: GateVerdict = {
      accepted: true,
      reason: null,
      score: 0.9,
      topPrompt: 'a damaged building',
      threshold: 0.35,
      modelVersion: 'gate-v1',
      skipped: false,
      width: 640,
      height: 480,
      ...verdict,
    };
    const gate = { check: vi.fn(async () => full), recordRejection: vi.fn(async () => undefined) };
    const service = new AssessmentPhotosService(
      prisma as unknown as PrismaService,
      ai as unknown as AiService,
      storage as unknown as PhotoStorageService,
      gate as unknown as BuildingGateService,
    );
    return { service, prisma, storage, ai, gate };
  };
  const file = async () => ({ buffer: await bricks(), mimetype: 'image/jpeg', size: 1000 });

  it('answers 422 NOT_A_BUILDING with the score, stores nothing, classifies nothing and logs the refusal', async () => {
    const { service, storage, ai, gate, prisma } = setup({ accepted: false, reason: 'clip', score: 0.04, topPrompt: 'a selfie' });
    const error = await service.upload(assessmentId, await file(), undefined, engineer).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getStatus()).toBe(422);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject({
      code: 'NOT_A_BUILDING',
      reason: 'clip',
      score: 0.04,
      threshold: 0.35,
      topPrompt: 'a selfie',
    });
    expect(storage.save).not.toHaveBeenCalled();
    expect(ai.classify).not.toHaveBeenCalled();
    expect(prisma.assessmentPhoto.create).not.toHaveBeenCalled();
    expect(gate.recordRejection).toHaveBeenCalledWith(expect.objectContaining({ accepted: false, score: 0.04 }), engineer, assessmentId);
  });

  it('checks the photo before it is stored or classified, and goes on when it shows a building', async () => {
    const { service, storage, ai, gate } = setup({ accepted: true });
    await expect(service.upload(assessmentId, await file(), undefined, engineer)).rejects.toThrow('stored');
    expect(gate.check).toHaveBeenCalledTimes(1);
    expect(gate.check.mock.invocationCallOrder[0]).toBeLessThan(storage.save.mock.invocationCallOrder[0]);
    expect(ai.classify).toHaveBeenCalledTimes(1);
    expect(gate.recordRejection).not.toHaveBeenCalled();
  });
});

/*
 * With the real model (backend/models/building_gate) and the dataset's test photos (D:\dataset\merged\test): real
 * building photos pass, photos without a building are refused. Skipped where either is missing (e.g. CI).
 */
const DATASET = process.env.GATE_TEST_IMAGES ?? 'D:/dataset/merged/test';
const haveModel = existsSync(resolve(gateDir(), 'gate_config.json')) && existsSync(resolve(gateDir(), 'building_gate.onnx'));
describe.skipIf(!haveModel || !existsSync(DATASET))('building gate: the real model on real photos', () => {
  const gate = new BuildingGateService();
  beforeAll(async () => {
    await gate.load();
  }, 120_000);
  const asStored = async (path: string) =>
    sharp(await readFile(path))
      .rotate()
      .resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();

  it.each([
    'intact/crisismmd_901705136782716928_1.jpg',
    'intact/crisismmd_904933387114340352_0.jpg',
    'intact/crisismmd_906927887454011394_0.jpg',
    'partial/crisismmd_870568320969453572_0.jpg',
    'partial/crisismmd_904796109759021059_1.jpg',
    'partial/crisismmd_904993803911790592_0.jpg',
    'severe/crisismmd_870570338723086337_0.jpg',
    'severe/crisismmd_901646377620578304_0.jpg',
    'severe/crisismmd_904464310436478976_0.jpg',
  ])(
    'accepts the building photo %s',
    async (name) => {
      const verdict = await gate.check(await asStored(resolve(DATASET, name)));
      expect(verdict).toMatchObject({ accepted: true, skipped: false, reason: null });
      expect(verdict.score).toBeGreaterThan(0.6);
    },
    60_000,
  );

  it.each(['intact/eidseg_train_nepal_eq_none_im_21327.jpg', 'intact/eidseg_test_nepal_eq_none_im_23699.jpg'])(
    'refuses %s (a group of people, no building)',
    async (name) => {
      const verdict = await gate.check(await asStored(resolve(DATASET, name)));
      expect(verdict).toMatchObject({ accepted: false, reason: 'clip', topPrompt: 'a group of people' });
    },
    60_000,
  );

  it('refuses a blank frame before the model runs', async () => {
    expect(await gate.check(await photo(1200, 900, () => [12, 12, 12]))).toMatchObject({ accepted: false, reason: 'blank', score: null });
  });
});
