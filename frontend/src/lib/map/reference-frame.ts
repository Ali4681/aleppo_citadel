import * as THREE from 'three';
import type { Coordinate, FeatureCollection, MapMeta } from './types';
import { getTags, polygonsOf } from './types';

export type ReferenceManifest = {
  registration: { matrix: number[][]; max_error_metres: number };
  reference_meta: MapMeta;
  presets: Record<string, { chunks: { geometry: string; colors: string; vertices: number; bytes: number }[] }>;
};

export function referenceMatrix(fit: number[][], origin: [number, number]) {
  return new THREE.Matrix4().set(fit[0][0], 0, -fit[1][0], fit[2][0] - origin[0], 0, 1, 0, 0, -fit[0][1], 0, fit[1][1], origin[1] - fit[2][1], 0, 0, 0, 1);
}

/** Same explicitly approximate mound policy as the reference homepage. */
export function referenceElevation(source: FeatureCollection, meta: MapMeta) {
  const project = (p: Coordinate) => new THREE.Vector2((p[0] - meta.lon0) * meta.kx, (p[1] - meta.lat0) * meta.ky);
  const rings = source.features
    .filter((f) => {
      const t = getTags(f.properties);
      return t.historic === 'castle' && t.natural === 'bare_rock';
    })
    .flatMap((f) => polygonsOf(f.geometry))
    .map((p) => {
      const ring = p[0].map(project),
        center = ring.reduce((sum, v) => sum.add(v), new THREE.Vector2()).divideScalar(ring.length);
      return { ring, center };
    });
  return (x: number, y: number) => {
    for (const { ring, center } of rings) {
      const p = new THREE.Vector2(x, y).sub(center),
        distance = p.length();
      if (!distance) return 24;
      const dir = p.clone().normalize();
      let boundary = Infinity;
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1].clone().sub(center),
          edge = ring[i].clone().sub(ring[i - 1]),
          den = dir.cross(edge);
        if (Math.abs(den) < 1e-8) continue;
        const t = a.cross(edge) / den,
          u = a.cross(dir) / den;
        if (t > 0 && u >= 0 && u <= 1) boundary = Math.min(boundary, t);
      }
      if (Number.isFinite(boundary) && distance < boundary) return 24 * Math.min(1, (1 - distance / boundary) / 0.12);
    }
    return 0;
  };
}
