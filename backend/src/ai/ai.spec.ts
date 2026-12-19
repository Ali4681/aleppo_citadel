import sharp from 'sharp';
import { combine, damageClass, overridden, PRESELECT_PERCENT, softmax } from './damage-classes.js';
import { AiService, parseModelConfig, preprocess, renderHeatmap } from './ai.service.js';
import { PhotoStorageService } from './photo-storage.service.js';

describe('damage classes', () => {
  it('softmax sums to one and keeps the order', () => {
    const p = softmax([2, 1, 0]);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(p[0]).toBeGreaterThan(p[1]);
    expect(softmax([1000, 1000, 1000]).every((v) => Math.abs(v - 1 / 3) < 1e-9)).toBe(true);
  });

  it('maps percentages to classes (0 · 1–49 · 50–100) and the pre-selected percentages back to their class', () => {
    expect([0, 1, 49, 50, 100].map(damageClass)).toEqual(['intact', 'partial', 'partial', 'severe', 'severe']);
    for (const [name, percent] of Object.entries(PRESELECT_PERCENT)) expect(damageClass(percent)).toBe(name);
  });

  it('combines photos by averaging probabilities and skips photos without a result', () => {
    const suggestion = combine([
      { probabilities: { intact: 0.6, partial: 0.3, severe: 0.1 }, modelVersion: 'v1' },
      { probabilities: { intact: 0.1, partial: 0.2, severe: 0.7 }, modelVersion: 'v1' },
      { probabilities: null },
    ]);
    expect(suggestion).toEqual({
      label: 'severe',
      confidence: 0.4,
      probabilities: { intact: 0.35, partial: 0.25, severe: 0.4 },
      severeProbability: 0.4,
      confident: false,
      threshold: 0.8,
      modelVersion: 'v1',
      photos: 2,
    });
    expect(combine([{ probabilities: null }])).toBeNull();
  });

  it('is confident only when the top class reaches the threshold', () => {
    const sure = combine([{ probabilities: { intact: 0.05, partial: 0.1, severe: 0.85 } }]);
    expect(sure).toMatchObject({ label: 'severe', confident: true, severeProbability: 0.85 });
    expect(combine([{ probabilities: { intact: 0.05, partial: 0.1, severe: 0.85 } }], 0.9)?.confident).toBe(false);
    expect(combine([{ probabilities: { intact: 0.1, partial: 0.8, severe: 0.1 } }])).toMatchObject({
      label: 'partial',
      confident: true,
      severeProbability: 0.1,
    });
  });

  it('flags an override only when the final class differs from a confident AI label', () => {
    expect(overridden('severe', true, 75)).toBe(false);
    expect(overridden('severe', true, 25)).toBe(true);
    expect(overridden('intact', true, 0)).toBe(false);
    expect(overridden('severe', false, 25)).toBeNull();
    expect(overridden(null, true, 25)).toBeNull();
    expect(overridden('partial', true, undefined)).toBeNull();
  });

  it('reads the snake_case model_config.json written by the export script', () => {
    const config = parseModelConfig({
      model_version: 'damage-effb0-fp32',
      model_file: 'damage.onnx',
      classes: ['intact', 'partial', 'severe'],
      input_name: 'input',
      output_names: ['logits', 'cam'],
      input_size: 224,
      resize_shorter: 255,
      confidence_threshold: 0.8,
      test_metrics: { accuracy: 0.729 },
    });
    expect(config).toMatchObject({
      modelVersion: 'damage-effb0-fp32',
      modelFile: 'damage.onnx',
      inputName: 'input',
      outputs: { logits: 'logits', cam: 'cam' },
      confidenceThreshold: 0.8,
      metrics: { accuracy: 0.729 },
    });
    expect(parseModelConfig({ model_version: 'x' })).toMatchObject({ modelFile: 'damage.onnx', confidenceThreshold: 0.8 });
    expect(() => parseModelConfig({ model_version: 'x', confidence_threshold: 2 })).toThrow();
    expect(() => parseModelConfig({})).toThrow();
  });
});

describe('photo links', () => {
  const storage = new PhotoStorageService();
  const id = '11111111-1111-4111-8111-111111111111';

  it('verifies its own signature and refuses tampering, other photos, other kinds and expired links', () => {
    const now = Date.UTC(2026, 11, 5, 10, 30);
    const url = new URL(storage.link(id, 'heatmap', now), 'http://x');
    const exp = url.searchParams.get('exp')!,
      sig = url.searchParams.get('sig')!;
    expect(storage.verify(id, 'heatmap', exp, sig, now)).toBe(true);
    expect(storage.verify(id, 'image', exp, sig, now)).toBe(false);
    expect(storage.verify('22222222-2222-4222-8222-222222222222', 'heatmap', exp, sig, now)).toBe(false);
    expect(storage.verify(id, 'heatmap', String(Number(exp) + 3600), sig, now)).toBe(false);
    expect(storage.verify(id, 'heatmap', exp, sig, Number(exp) * 1000 + 1)).toBe(false);
  });

  it('is stable within the hour (cacheable) and never resolves outside the upload directory', () => {
    expect(storage.link(id, 'image', Date.UTC(2026, 11, 5, 10, 1))).toBe(storage.link(id, 'image', Date.UTC(2026, 11, 5, 10, 59)));
    expect(() => storage.absolute('../secrets.txt')).toThrow();
  });
});

describe('preprocessing and heatmap', () => {
  const config = {
    inputSize: 224,
    resizeShorter: 255,
    mean: [0.485, 0.456, 0.406] as [number, number, number],
    std: [0.229, 0.224, 0.225] as [number, number, number],
  };

  it('resizes the shorter side, centre-crops to 224 and normalises into NCHW', async () => {
    const image = await sharp({ create: { width: 800, height: 400, channels: 3, background: { r: 255, g: 0, b: 0 } } })
      .jpeg()
      .toBuffer();
    const { tensor, width, height, crop } = await preprocess(image, config);
    expect(tensor).toHaveLength(3 * 224 * 224);
    expect([width, height]).toEqual([800, 400]);
    expect(tensor[0]).toBeCloseTo((1 - 0.485) / 0.229, 1);
    expect(tensor[224 * 224]).toBeCloseTo((0 - 0.456) / 0.224, 1);
    expect(crop.size).toBeCloseTo((224 * 400) / 255, 3);
    expect(crop.left + crop.size / 2).toBeCloseTo(400, 0);
  });

  it('renders the predicted class map as a transparent PNG the size of the photo', async () => {
    const cam = new Float32Array(3 * 4 * 4);
    cam[2 * 16 + 5] = 1;
    const png = await renderHeatmap(cam, [1, 3, 4, 4], 2, { left: 200, top: 0, size: 400 }, 800, 400);
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['png', 800, 400, true]);
    const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    expect(data[3]).toBe(0);
  });

  it('feathers the overlay: strong in the crop, no hard edge at its border, empty far outside', async () => {
    const cam = new Float32Array(7 * 7).fill(1);
    const png = await renderHeatmap(cam, [1, 1, 7, 7], 0, { left: 200, top: 0, size: 400 }, 800, 400);
    const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * 800 + x) * 4 + 3];
    expect(alpha(400, 200)).toBeGreaterThan(180);
    expect(alpha(20, 200)).toBe(0);
    // Across the crop's left edge the opacity ramps over many pixels instead of jumping.
    expect(alpha(200, 200)).toBeGreaterThan(20);
    expect(alpha(200, 200)).toBeLessThan(alpha(240, 200));
  });

  it('runs unavailable when the model files are missing', async () => {
    process.env.AI_MODEL_DIR = 'does-not-exist';
    const ai = new AiService();
    await ai.onModuleInit();
    expect(ai.status()).toEqual({
      available: false,
      modelVersion: null,
      classes: ['intact', 'partial', 'severe'],
      confidenceThreshold: 0.8,
      heatmap: false,
      metrics: null,
    });
    expect(await ai.classify(Buffer.from('x'))).toBeNull();
    delete process.env.AI_MODEL_DIR;
  });
});
