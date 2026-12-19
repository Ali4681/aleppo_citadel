/**
 * The 3D map's frame, shared by the exports: WGS84 ↔ UTM zone 37N (EPSG:32637) and the voxel model's metric origin.
 * Mirrors frontend/src/lib/map/utm37.ts and the city model manifests (frontend/public/aleppo-model-*m/manifest.json):
 * scene x = easting − origin[0], scene z = −(northing − origin[1]), y up, metres.
 */
const A = 6378137,
  F = 1 / 298.257223563,
  E2 = F * (2 - F),
  EP2 = E2 / (1 - E2),
  K0 = 0.9996,
  LON0 = (39 * Math.PI) / 180;

/** The city models' origin in EPSG:32637 (every resolution uses the same one). */
export const MODEL_ORIGIN: readonly [number, number] = [334600, 4007464];

export function wgs84ToUtm37(longitude: number, latitude: number): [number, number] {
  const phi = (latitude * Math.PI) / 180,
    sin = Math.sin(phi),
    cos = Math.cos(phi),
    tan = Math.tan(phi);
  const n = A / Math.sqrt(1 - E2 * sin * sin),
    t = tan * tan,
    c = EP2 * cos * cos,
    a = cos * ((longitude * Math.PI) / 180 - LON0);
  const m =
    A *
    ((1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 ** 3) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 * E2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 * E2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const easting = K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * EP2) * a ** 5) / 120) + 500000;
  const northing =
    K0 * (m + n * tan * ((a * a) / 2 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * EP2) * a ** 6) / 720));
  return [easting, northing];
}

export function utm37ToWgs84(easting: number, northing: number): [number, number] {
  const x = easting - 500000,
    m = northing / K0;
  const mu = m / (A * (1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 * E2 * E2) / 256)),
    e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin = Math.sin(phi1),
    cos = Math.cos(phi1),
    tan = Math.tan(phi1),
    n1 = A / Math.sqrt(1 - E2 * sin * sin),
    t1 = tan * tan,
    c1 = EP2 * cos * cos,
    r1 = (A * (1 - E2)) / (1 - E2 * sin * sin) ** 1.5,
    d = x / (n1 * K0);
  const lat =
    phi1 -
    ((n1 * tan) / r1) *
      ((d * d) / 2 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * EP2) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * EP2 - 3 * c1 * c1) * d ** 6) / 720);
  const lon = (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 + ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * EP2 + 24 * t1 * t1) * d ** 5) / 120) / cos + LON0;
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

/** Metres from the model origin: east and north (the scene's z is −north). */
export function toLocal(longitude: number, latitude: number): [number, number] {
  const [easting, northing] = wgs84ToUtm37(longitude, latitude);
  return [easting - MODEL_ORIGIN[0], northing - MODEL_ORIGIN[1]];
}

export type Position = number[];
/** Polygons of a GeoJSON Polygon or MultiPolygon (each a list of rings), anything else gives none. */
export function polygonsOf(geometry: unknown): Position[][][] {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (g?.type === 'Polygon') return [g.coordinates as Position[][]];
  if (g?.type === 'MultiPolygon') return g.coordinates as Position[][][];
  return [];
}
/** Lines of a GeoJSON LineString or MultiLineString. */
export function linesOf(geometry: unknown): Position[][] {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  if (g?.type === 'LineString') return [g.coordinates as Position[]];
  if (g?.type === 'MultiLineString') return g.coordinates as Position[][];
  return [];
}
/** The point of a GeoJSON Point. */
export function pointOf(geometry: unknown): Position | null {
  const g = geometry as { type?: string; coordinates?: unknown } | null;
  return g?.type === 'Point' ? (g.coordinates as Position) : null;
}
