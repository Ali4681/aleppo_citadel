/**
 * Measures the building gate with the API's own code (BuildingGateService: sharp preprocessing, ONNX, prompts):
 *   1. real building photos: N per class (intact / partial / severe) from the dataset's test split, by source. The
 *      split also holds photos that show no building (EIDSeg "no damage" selfies, crowds, dogs): they are hand
 *      labelled in models/building_gate/eval_labels.json and counted apart, as non-building photos the gate should
 *      refuse, so the pass rate is measured on photos that do show a building;
 *   2. non-building photos: the CrisisMMD images the dataset build's CLIP filter removed (a rough negative set: it
 *      holds some images that do show buildings) and synthetic blank, dark and tiny images;
 *   3. Node vs PyTorch: the accept mass for the export's reference images (export_report.json);
 *   4. a threshold sweep, so a change to the threshold can be judged on both sides.
 * Every photo is first re-encoded as the upload stores it (upright JPEG, long side at most 2048).
 *
 *   npx tsx scripts/eval-building-gate.ts [--dataset D:\dataset] [--per-class 100] [--negatives 200] [--threshold 0.35]
 *
 * Writes models/building_gate/eval_report.json.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { BuildingGateService, DEFAULT_GATE_THRESHOLD, gateDir, precheck } from '../src/ai/building-gate.service.js';

const args = new Map<string, string>();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index].replace(/^--/, ''), process.argv[index + 1]);
const DATASET = args.get('dataset') ?? 'D:\\dataset';
const PER_CLASS = Number(args.get('per-class') ?? 100);
const NEGATIVES = Number(args.get('negatives') ?? 200);
const THRESHOLD = Number(args.get('threshold') ?? DEFAULT_GATE_THRESHOLD);
const SWEEP = [0.2, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.7];

/** Deterministic shuffle (mulberry32), so every run measures the same photos. */
function shuffled<T>(items: T[], seed = 7): T[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other], copy[index]];
  }
  return copy;
}

/** A minimal CSV reader (quoted fields with commas). */
function parseCsv(text: string) {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const cells: string[] = [];
    let cell = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (quoted) {
        if (char === '"' && line[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === ',') {
        cells.push(cell);
        cell = '';
      } else cell += char;
    }
    cells.push(cell);
    rows.push(cells);
  }
  const [head, ...body] = rows;
  return body.map((row) => Object.fromEntries(head.map((name, index) => [name, row[index] ?? ''])));
}

const asStored = (buffer: Buffer) =>
  sharp(buffer).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();

type Scored = {
  path: string;
  group: string;
  source?: string;
  label?: 'building' | 'not_building' | 'borderline';
  reason: string | null;
  score: number | null;
  topPrompt: string | null;
};
const gate = new BuildingGateService();

async function scoreFile(path: string, group: string, source?: string): Promise<Scored | null> {
  let stored: Buffer;
  try {
    stored = await asStored(await readFile(path));
  } catch {
    return null;
  }
  const pre = await precheck(stored);
  if (pre.reason) return { path, group, source, reason: pre.reason, score: null, topPrompt: null };
  const result = await gate.score(stored);
  return { path, group, source, reason: null, score: result ? result.score : null, topPrompt: result?.topPrompt ?? null };
}

const passes = (item: Scored, threshold: number) => item.reason === null && item.score !== null && item.score >= threshold;
const rate = (items: Scored[], threshold: number) => (items.length ? items.filter((item) => passes(item, threshold)).length / items.length : NaN);
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

await gate.load();
if (!gate.available) throw new Error(`The building gate is not loaded (looked in ${gateDir()}).`);
gate.setThreshold(THRESHOLD);

// 1. Real building photos (hand labels say which test photos show no building).
const labels = parseCsv(await readFile(resolve(DATASET, 'merged', 'labels.csv'), 'utf8')).filter((row) => row.split === 'test');
const handPath = resolve(gateDir(), 'eval_labels.json');
const hand = existsSync(handPath)
  ? (JSON.parse(await readFile(handPath, 'utf8')) as { not_building: string[]; borderline: string[] })
  : { not_building: [], borderline: [] };
const labelOf = (relative: string): Scored['label'] =>
  hand.not_building.includes(`merged/${relative}`) ? 'not_building' : hand.borderline.includes(`merged/${relative}`) ? 'borderline' : 'building';
const sampled: Scored[] = [];
for (const name of ['intact', 'partial', 'severe']) {
  for (const row of shuffled(labels.filter((item) => item.class === name)).slice(0, PER_CLASS)) {
    const scored = await scoreFile(resolve(DATASET, 'merged', row.path), name, row.source);
    if (scored) sampled.push({ ...scored, label: labelOf(row.path) });
  }
}
const positives = sampled.filter((item) => item.label === 'building');
const borderline = sampled.filter((item) => item.label === 'borderline');
const inSplitNegatives = sampled.filter((item) => item.label === 'not_building');

// 2. Non-building photos.
const removedCsv = resolve(DATASET, 'build_reports', 'clip_removed.csv');
const negatives: Scored[] = [];
if (existsSync(removedCsv)) {
  for (const row of shuffled(parseCsv(await readFile(removedCsv, 'utf8'))).slice(0, NEGATIVES)) {
    const scored = await scoreFile(row.path, 'removed_by_dataset_filter', row.top_prompt);
    if (scored) negatives.push(scored);
  }
}
const synthetic: [string, () => Promise<Buffer>][] = [
  [
    'white',
    () =>
      sharp({ create: { width: 1200, height: 900, channels: 3, background: '#ffffff' } })
        .jpeg()
        .toBuffer(),
  ],
  [
    'black',
    () =>
      sharp({ create: { width: 1200, height: 900, channels: 3, background: '#000000' } })
        .jpeg()
        .toBuffer(),
  ],
  [
    'grey',
    () =>
      sharp({ create: { width: 1200, height: 900, channels: 3, background: '#808080' } })
        .jpeg()
        .toBuffer(),
  ],
  [
    'lens cap (dark noise)',
    () =>
      sharp(Buffer.from(Array.from({ length: 400 * 300 * 3 }, (_, index) => (index * 2654435761) % 13)), { raw: { width: 400, height: 300, channels: 3 } })
        .jpeg()
        .toBuffer(),
  ],
  [
    'tiny 100 x 80',
    () =>
      sharp({ create: { width: 100, height: 80, channels: 3, background: '#a08060' } })
        .jpeg()
        .toBuffer(),
  ],
];
const syntheticResults: Scored[] = [];
for (const [name, make] of synthetic) {
  const stored = await asStored(await make());
  const verdict = await gate.check(stored);
  syntheticResults.push({ path: name, group: 'synthetic', reason: verdict.reason, score: verdict.score, topPrompt: verdict.topPrompt });
}

// 3. Node vs PyTorch on the export's reference images (no re-encode here: the export read the files as they are).
const reportPath = resolve(gateDir(), 'export_report.json');
let parity: { images: number; maxDiff: number } | null = null;
if (existsSync(reportPath)) {
  const reference = (JSON.parse(await readFile(reportPath, 'utf8')) as { reference_scores?: Record<string, number> }).reference_scores ?? {};
  let maxDiff = 0,
    images = 0;
  for (const [path, expected] of Object.entries(reference)) {
    const result = await gate.score(await readFile(path));
    if (!result) continue;
    maxDiff = Math.max(maxDiff, Math.abs(result.score - expected));
    images += 1;
  }
  parity = { images, maxDiff: Math.round(maxDiff * 1e5) / 1e5 };
}

// 4. Report.
const byGroup = (items: Scored[], key: 'group' | 'source') =>
  Object.fromEntries(
    [...new Set(items.map((item) => item[key] ?? '?'))].map((name) => {
      const group = items.filter((item) => (item[key] ?? '?') === name);
      return [name, { n: group.length, passRate: Math.round(rate(group, THRESHOLD) * 1000) / 1000 }];
    }),
  );
const prechecked = (items: Scored[]) =>
  Object.fromEntries(['too_small', 'blank', 'too_dark'].map((reason) => [reason, items.filter((item) => item.reason === reason).length]));
const refused = positives.filter((item) => !passes(item, THRESHOLD)).sort((a, b) => (a.score ?? -1) - (b.score ?? -1));
const rawRefused = sampled.filter((item) => !passes(item, THRESHOLD)).length;
const report = {
  threshold: THRESHOLD,
  modelVersion: gate.modelVersion,
  measuredAt: new Date().toISOString(),
  sampled: { n: sampled.length, perClass: PER_CLASS, rawPassRate: 1 - rawRefused / sampled.length, byClass: byGroup(sampled, 'group') },
  inSplitNotBuilding: { n: inSplitNegatives.length, refusedRate: 1 - rate(inSplitNegatives, THRESHOLD) },
  borderline: { n: borderline.length, refused: borderline.filter((item) => !passes(item, THRESHOLD)).length },
  positives: {
    n: positives.length,
    passRate: rate(positives, THRESHOLD),
    byClass: byGroup(positives, 'group'),
    bySource: byGroup(positives, 'source'),
    refusedByPrecheck: prechecked(positives),
    refused: refused.map((item) => ({
      path: item.path,
      class: item.group,
      source: item.source,
      reason: item.reason ?? 'clip',
      score: item.score,
      topPrompt: item.topPrompt,
    })),
  },
  negatives: { n: negatives.length, refusedRate: 1 - rate(negatives, THRESHOLD), refusedByPrecheck: prechecked(negatives) },
  synthetic: syntheticResults.map((item) => ({
    name: item.path,
    refused: !passes(item, THRESHOLD),
    reason: item.reason ?? (passes(item, THRESHOLD) ? null : 'clip'),
    score: item.score,
    topPrompt: item.topPrompt,
  })),
  sweep: SWEEP.map((threshold) => ({
    threshold,
    buildingPassRate: rate(positives, threshold),
    notBuildingRefusedRate: 1 - rate(inSplitNegatives, threshold),
    removedSetRefusedRate: 1 - rate(negatives, threshold),
  })),
  nodeVsPytorch: parity,
};
await writeFile(resolve(gateDir(), 'eval_report.json'), JSON.stringify(report, null, 2));

console.log(`Building gate ${report.modelVersion}, threshold ${THRESHOLD}`);
console.log(
  `Sampled ${sampled.length} test photos (${PER_CLASS} per class): raw pass ${pct(report.sampled.rawPassRate)}; ${inSplitNegatives.length} of them show no building (hand labels), ${borderline.length} borderline`,
);
for (const [name, value] of Object.entries(report.sampled.byClass)) console.log(`  raw ${name.padEnd(10)} n=${value.n}  pass ${pct(value.passRate)}`);
console.log(`Real building photos: ${positives.length}, pass ${pct(report.positives.passRate)} (refused ${refused.length})`);
for (const [name, value] of Object.entries(report.positives.byClass)) console.log(`  ${name.padEnd(10)} n=${value.n}  pass ${pct(value.passRate)}`);
for (const [name, value] of Object.entries(report.positives.bySource)) console.log(`  source ${name.padEnd(10)} n=${value.n}  pass ${pct(value.passRate)}`);
console.log(`  refused before the model: ${JSON.stringify(report.positives.refusedByPrecheck)}`);
for (const item of report.positives.refused)
  console.log(`  refused ${item.class}/${item.source}: ${item.reason} score=${item.score} top="${item.topPrompt}" ${item.path}`);
console.log(`Borderline (a building visible, not the subject): ${borderline.length}, refused ${report.borderline.refused}`);
console.log(`Non-building photos in the split (selfies, crowds, dogs…): ${inSplitNegatives.length}, refused ${pct(report.inSplitNotBuilding.refusedRate)}`);
console.log(`Removed by the dataset's own CLIP filter (rough negatives): ${negatives.length}, refused ${pct(report.negatives.refusedRate)}`);
for (const item of report.synthetic)
  console.log(
    `  synthetic ${item.name.padEnd(22)} ${item.refused ? 'refused' : 'PASSED'} (${item.reason ?? 'ok'}${item.score != null ? `, score ${item.score.toFixed(3)}` : ''})`,
  );
console.log('Sweep: threshold  building pass  non-building refused  removed-set refused');
for (const row of report.sweep)
  console.log(
    `        ${row.threshold.toFixed(2)}       ${pct(row.buildingPassRate).padStart(6)}         ${pct(row.notBuildingRefusedRate).padStart(6)}               ${pct(row.removedSetRefusedRate).padStart(6)}`,
  );
if (parity) console.log(`Node vs PyTorch accept mass on ${parity.images} images: max diff ${parity.maxDiff}`);
