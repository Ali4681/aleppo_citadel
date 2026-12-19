/**
 * Draws the app mark (src/lib/brand-mark.json) as SVG and renders every icon and splash PNG from it:
 *
 *   node scripts/brand-assets.mjs
 *
 * Uses the backend's sharp (the app itself does not depend on it). Outputs:
 *   assets/brand/mark.svg, assets/brand/icon.svg          sources (mark alone; mark on graphite)
 *   assets/images/icon.png                    1024, graphite full bleed (iOS, Android legacy, Expo Go)
 *   assets/images/android-icon-foreground.png 1024, transparent, mark inside the adaptive icon's 66 % safe circle
 *   assets/images/android-icon-background.png 1024, graphite
 *   assets/images/android-icon-monochrome.png 1024, white mark (Android 13 themed icons)
 *   assets/images/splash-icon.png             1024, transparent, mark inside Android 12's visible splash circle
 *   assets/images/favicon.png                 48
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sharp = createRequire(resolve(root, '../backend/package.json'))('sharp');
const mark = JSON.parse(readFileSync(resolve(root, 'src/lib/brand-mark.json'), 'utf8'));

/** The mark's size in block units. */
const unitsW = mark.cols + (mark.cols - 1) * mark.gap;
const unitsH = mark.rows + (mark.rows - 1) * mark.gap;

/** The blocks as SVG rects, the mark `width` px wide with its top-left at (x, y). */
function blocks(width, x, y, color) {
  const unit = width / unitsW;
  return mark.blocks
    .map(([col, row, tone]) => {
      const left = x + col * (1 + mark.gap) * unit;
      const top = y + (mark.rows - 1 - row) * (1 + mark.gap) * unit;
      const r = mark.radius * unit;
      return `<rect x="${left.toFixed(2)}" y="${top.toFixed(2)}" width="${unit.toFixed(2)}" height="${unit.toFixed(2)}" rx="${r.toFixed(2)}" fill="${color ?? mark.colors[tone]}"/>`;
    })
    .join('');
}

/** A square canvas with the mark centred at `fraction` of its width (optically: a hair above the centre). */
function canvas(size, fraction, { background, color } = {}) {
  const width = size * fraction;
  const height = width * (unitsH / unitsW);
  const x = (size - width) / 2;
  const y = (size - height) / 2 - size * 0.01;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${background ? `<rect width="${size}" height="${size}" fill="${background}"/>` : ''}${blocks(width, x, y, color)}</svg>`;
}

const out = (path) => {
  const full = resolve(root, path);
  mkdirSync(dirname(full), { recursive: true });
  return full;
};
const png = (svg, path, size = 1024) => sharp(Buffer.from(svg)).resize(size, size).png({ compressionLevel: 9 }).toFile(out(path));

const markOnly = (() => {
  const unit = 100;
  const w = unitsW * unit,
    h = unitsH * unit;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${blocks(w, 0, 0)}</svg>`;
})();

writeFileSync(out('assets/brand/mark.svg'), markOnly);
writeFileSync(out('assets/brand/icon.svg'), canvas(1024, 0.64, { background: mark.colors.graphite }));
await png(canvas(1024, 0.64, { background: mark.colors.graphite }), 'assets/images/icon.png');
await png(canvas(1024, 0.5), 'assets/images/android-icon-foreground.png');
await png(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="${mark.colors.graphite}"/></svg>`,
  'assets/images/android-icon-background.png',
);
await png(canvas(1024, 0.5, { color: '#FFFFFF' }), 'assets/images/android-icon-monochrome.png');
await png(canvas(1024, 0.56), 'assets/images/splash-icon.png');
await png(canvas(1024, 0.7, { background: mark.colors.graphite }), 'assets/images/favicon.png', 48);
console.log('Brand assets written.');
