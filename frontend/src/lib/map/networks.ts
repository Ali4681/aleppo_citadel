/**
 * How the 3D map draws utility networks. The networks themselves come from the database (GET /networks/geojson);
 * this file holds only the drawing spec per kind (colour, depth, overhead height) and the shapes the models take.
 * The sample networks are written by backend/prisma/seed-networks.ts and carry sampleData: true.
 */
export type NetworkKind = 'electricity' | 'sewer' | 'telephone' | 'water';
export type Point2 = [number, number];
export type NodeType = 'pole' | 'transformer' | 'manhole' | 'valve' | 'junction';
/** Names are message keys utilities.network.<kind>; attribute codes are labelled with utilities.field.<code>. */
export interface NetworkSpec { color: string; depth: number; height: number; overhead: boolean; }
export const NETWORKS: Record<NetworkKind, NetworkSpec> = {
  electricity: { color: '#e8b946', depth: 0, height: 8.8, overhead: true },
  sewer: { color: '#ba7952', depth: 2.6, height: 0, overhead: false },
  telephone: { color: '#a899c2', depth: 0, height: 6.2, overhead: true },
  water: { color: '#4f9fae', depth: 1.35, height: 0, overhead: false },
};
export const NETWORK_KINDS = Object.keys(NETWORKS) as NetworkKind[];
export interface NetworkEdge {
  id: string; kind: NetworkKind; from: Point2; to: Point2;
  fromHeight: number; toHeight: number; depth: number; height: number;
  diameterMm: number; length: number; road: string; status: 'normal' | 'maintenance';
  attributes: Record<string, string | number>; sample: boolean;
}
export interface NetworkNode {
  id: string; kind: NetworkKind; point: Point2; depth: number; height: number;
  connections: number; nodeType: NodeType; sample: boolean;
}
export interface NetworkData { edges: NetworkEdge[]; nodes: NetworkNode[]; }

/** The database utility type as the map's drawing kind (stormwater draws like wastewater). */
export const kindOf = (value: unknown): NetworkKind => {
  const type = String(value || '').toUpperCase();
  return type === 'WATER' ? 'water' : type === 'WASTEWATER' || type === 'STORMWATER' ? 'sewer' : type === 'ELECTRICITY' ? 'electricity' : 'telephone';
};
