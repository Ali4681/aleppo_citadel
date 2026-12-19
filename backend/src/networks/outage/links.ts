/**
 * Building ↔ network links: each building is served by the nearest node of each network type within a maximum
 * distance of its footprint (0 m when the node is inside it). Coordinates are projected to a local plane around the
 * city (equirectangular, error well under 0.5 % over Aleppo) and looked up in a
 * grid, so 16k buildings × 17k nodes take well under a second.
 */
type Position = number[];
type Shape = { type?: string; coordinates?: unknown } | null | undefined;
export type LinkNode = { id: string; type: string; lon: number; lat: number };
export type LinkBuilding = { id: string; geometry: Shape };
export type Link = { buildingId: string; utilityType: string; nodeId: string; distanceM: number };

const EARTH_RADIUS = 6_371_008.8;
const rad = (value: number) => (value * Math.PI) / 180;

function rings(shape: Shape): Position[][] {
  if (shape?.type === 'Polygon') return shape.coordinates as Position[][];
  if (shape?.type === 'MultiPolygon') return (shape.coordinates as Position[][][]).flat();
  return [];
}

export function computeLinks(buildings: readonly LinkBuilding[], nodes: readonly LinkNode[], maxDistance: number): Link[] {
  if (!nodes.length) return [];
  const lat0 = nodes.reduce((sum, node) => sum + node.lat, 0) / nodes.length;
  const kx = EARTH_RADIUS * Math.cos(rad(lat0)) * (Math.PI / 180),
    ky = EARTH_RADIUS * (Math.PI / 180);
  const cell = Math.max(10, maxDistance);
  const grid = new Map<string, Map<string, { id: string; x: number; y: number }[]>>();
  for (const node of nodes) {
    const x = node.lon * kx,
      y = node.lat * ky,
      key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const byType = grid.get(key) ?? new Map();
    grid.set(key, byType);
    const list = byType.get(node.type) ?? [];
    byType.set(node.type, list);
    list.push({ id: node.id, x, y });
  }
  const links: Link[] = [];
  for (const building of buildings) {
    const shape = rings(building.geometry).map((ring) => ring.map(([lon, lat]) => [lon * kx, lat * ky] as [number, number]));
    if (!shape.length || !shape[0].length) continue;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const [x, y] of shape.flat()) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const best = new Map<string, { id: string; distance: number }>();
    for (let gx = Math.floor((minX - maxDistance) / cell); gx <= Math.floor((maxX + maxDistance) / cell); gx += 1) {
      for (let gy = Math.floor((minY - maxDistance) / cell); gy <= Math.floor((maxY + maxDistance) / cell); gy += 1) {
        for (const [type, list] of grid.get(`${gx},${gy}`) ?? []) {
          for (const node of list) {
            if (node.x < minX - maxDistance || node.x > maxX + maxDistance || node.y < minY - maxDistance || node.y > maxY + maxDistance) continue;
            const distance = toFootprint(node.x, node.y, shape);
            if (distance > maxDistance) continue;
            const current = best.get(type);
            if (!current || distance < current.distance || (distance === current.distance && node.id < current.id)) best.set(type, { id: node.id, distance });
          }
        }
      }
    }
    for (const [type, { id, distance }] of best)
      links.push({ buildingId: building.id, utilityType: type, nodeId: id, distanceM: Math.round(distance * 100) / 100 });
  }
  return links;
}

/** Distance from a point to a footprint (even-odd over all rings): 0 inside, else to the nearest edge. */
export function toFootprint(px: number, py: number, shape: [number, number][][]): number {
  let inside = false,
    best = Infinity;
  for (const ring of shape) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i],
        [xj, yj] = ring[j];
      if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
      const dx = xi - xj,
        dy = yi - yj,
        lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? Math.max(0, Math.min(1, ((px - xj) * dx + (py - yj) * dy) / lengthSquared)) : 0;
      best = Math.min(best, Math.hypot(px - (xj + t * dx), py - (yj + t * dy)));
    }
  }
  return inside ? 0 : best;
}
