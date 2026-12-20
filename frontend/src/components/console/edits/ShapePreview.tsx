'use client';
/**
 * A proposed shape next to the current one, for the reviewer and the editor: the current footprint or line solid, the
 * proposed one dashed in the info colour, north up, scaled to fit, with a 10 m scale bar and the change in area (m²)
 * or length (m). Drawn from the GeoJSON in a local metric frame, so it needs no map tiles and works offline.
 */
import styles from './edits.module.css';
import { endsOfValue, markerPath, roadEnds } from '@/lib/map/dead-ends';
import { useI18n } from '@/i18n/react';
import { formatNumber, isolate } from '@/i18n/format';
import { dataLabel } from '@/i18n/translate';

type Shape = { type: string; coordinates: unknown } | null | undefined;
type XY = [number, number];

const EARTH = 6_371_008.8,
  RAD = Math.PI / 180;

/** Outer rings of a (Multi)Polygon, or the parts of a (Multi)LineString. */
export function partsOf(shape: Shape): number[][][] {
  if (!shape) return [];
  const c = shape.coordinates as never;
  if (shape.type === 'Polygon') return [(c as number[][][])[0]].filter(Boolean);
  if (shape.type === 'MultiPolygon') return (c as number[][][][]).map((polygon) => polygon[0]).filter(Boolean);
  if (shape.type === 'LineString') return [c as number[][]];
  if (shape.type === 'MultiLineString') return c as number[][][];
  return [];
}

function project(parts: number[][][], lat0: number, lon0: number): XY[][] {
  const kx = EARTH * RAD * Math.cos(lat0 * RAD),
    ky = EARTH * RAD;
  return parts.map((part) => part.map(([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky] as XY));
}

/** Area in m² (outer rings; holes are not edited) or length in m, as the API measures them. */
export function measure(shape: Shape): number {
  const parts = partsOf(shape);
  if (!parts.length) return 0;
  const all = parts.flat();
  const lat0 = all.reduce((sum, p) => sum + p[1], 0) / all.length,
    lon0 = all.reduce((sum, p) => sum + p[0], 0) / all.length;
  const xy = project(parts, lat0, lon0);
  const line = shape!.type.includes('Line');
  let total = 0;
  for (const part of xy)
    if (line) for (let i = 1; i < part.length; i++) total += Math.hypot(part[i][0] - part[i - 1][0], part[i][1] - part[i - 1][1]);
    else {
      let sum = 0;
      for (let i = 0; i < part.length - 1; i++) sum += part[i][0] * part[i + 1][1] - part[i + 1][0] * part[i][1];
      total += Math.abs(sum / 2);
    }
  return total;
}

export default function ShapePreview({
  current,
  proposed,
  entity,
  deadEnds,
  caption,
  proposedLabel,
}: {
  current: Shape;
  proposed: Shape;
  entity: 'building' | 'road';
  /** Roads: the dead ends now (solid) and proposed (dashed), drawn as "⊥" at the road ends. */
  deadEnds?: { current: string; proposed: string };
  /** Replaces the area or length change under the drawing (a closure shows its closed length instead). */
  caption?: React.ReactNode;
  /** The legend of the dashed shape (default "Proposed"). */
  proposedLabel?: React.ReactNode;
}) {
  const { t } = useI18n();
  const before = partsOf(current),
    after = partsOf(proposed);
  const all = [...before, ...after].flat();
  if (!all.length) return null;
  const lat0 = all.reduce((sum, p) => sum + p[1], 0) / all.length,
    lon0 = all.reduce((sum, p) => sum + p[0], 0) / all.length;
  const a = project(before, lat0, lon0),
    b = project(after, lat0, lon0);
  const points = [...a, ...b].flat();
  const minX = Math.min(...points.map((p) => p[0])),
    maxX = Math.max(...points.map((p) => p[0])),
    minY = Math.min(...points.map((p) => p[1])),
    maxY = Math.max(...points.map((p) => p[1]));
  const size = 240,
    pad = 18,
    span = Math.max(maxX - minX, maxY - minY, 5),
    scale = (size - pad * 2) / span;
  // North up: y grows downwards on screen.
  const toScreen = ([x, y]: XY) =>
    `${(pad + (x - minX) * scale + ((span - (maxX - minX)) * scale) / 2).toFixed(1)},${(size - pad - (y - minY) * scale - ((span - (maxY - minY)) * scale) / 2).toFixed(1)}`;
  const line = entity === 'road';
  const draw = (parts: XY[][], className: string) =>
    parts.map((part, index) =>
      line ? (
        <polyline key={index} className={className} points={part.map(toScreen).join(' ')} />
      ) : (
        <polygon key={index} className={className} points={part.slice(0, -1).map(toScreen).join(' ')} />
      ),
    );
  // Dead ends: the current ones on the current line, the proposed ones on the proposed line (or the same one).
  const deadEndMarks = (shape: Shape, value: string, className: string) => {
    const ends = shape ? roadEnds(shape as never) : null;
    if (!ends) return null;
    const point = ([lon, lat]: [number, number]): { x: number; y: number } => {
      const [x, y] = toScreen(project([[[lon, lat]]], lat0, lon0)[0][0])
        .split(',')
        .map(Number);
      return { x, y };
    };
    return endsOfValue(value).map((end) => (
      <path key={`${className}-${end}`} className={className} d={markerPath(point(ends[end].position), point(ends[end].previous), 8)} />
    ));
  };
  const was = measure(current),
    now = measure(proposed);
  const unit = (value: number) =>
    isolate(t(line ? 'common.unit.metres' : 'edits.unit.squareMetres', { value: formatNumber(value, { maximumFractionDigits: value < 100 ? 1 : 0 }) }));
  const delta = now - was;
  const bar = 10 * scale;
  return (
    <figure className={styles.preview}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t(line ? 'edits.preview.lineLabel' : 'edits.preview.footprintLabel')}>
        {draw(a, line ? styles.currentLine : styles.current)}
        {draw(b, line ? styles.proposedLine : styles.proposed)}
        {deadEnds && deadEndMarks(current, deadEnds.current, styles.deadEndCurrent)}
        {deadEnds && deadEndMarks(proposed ?? current, deadEnds.proposed, styles.deadEndProposed)}
        <line className={styles.scaleBar} x1={pad} x2={pad + bar} y1={size - 6} y2={size - 6} />
        <text className={styles.scaleText} x={pad + bar + 4} y={size - 3}>
          {t('common.unit.metres', { value: formatNumber(10) })}
        </text>
      </svg>
      <figcaption>
        <span className={styles.legendCurrent}>{t('edits.preview.current')}</span>
        <span className={styles.legendProposed}>{proposedLabel ?? t('edits.preview.proposed')}</span>
        {caption && <span className={styles.delta}>{caption}</span>}
        {deadEnds && (
          <span className={styles.delta}>
            {t('roads.deadEnd.change', { before: dataLabel('admin.enum', deadEnds.current), after: dataLabel('admin.enum', deadEnds.proposed) })}
          </span>
        )}
        {current && proposed && !caption && (
          <span className={styles.delta}>
            {t(line ? 'edits.preview.lengthChange' : 'edits.preview.areaChange', {
              before: unit(was),
              after: unit(now),
              change: isolate(`${delta >= 0 ? '+' : '−'}${formatNumber(Math.abs(delta), { maximumFractionDigits: 1 })}`),
            })}
          </span>
        )}
      </figcaption>
    </figure>
  );
}
