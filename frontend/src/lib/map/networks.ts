/**
 * How the 3D map draws utility networks. The networks themselves come from the database (GET /networks/geojson);
 * this file holds only the drawing spec per kind (colour, depth, overhead height) and the shapes the models take.
 * The sample networks are written by backend/prisma/seed-networks.ts and carry sampleData: true.
 */
export type NetworkKind = 'electricity' | 'sewer' | 'telephone' | 'water';
export type Point2 = [number, number];
export type NodeType = 'pole' | 'transformer' | 'manhole' | 'valve' | 'junction';
/** Names are message keys utilities.network.<kind>; attribute codes are labelled with utilities.field.<code>. */
export interface NetworkSpec {
  color: string;
  depth: number;
  height: number;
  overhead: boolean;
}
export const NETWORKS: Record<NetworkKind, NetworkSpec> = {
  electricity: { color: '#e8b946', depth: 0, height: 8.8, overhead: true },
  sewer: { color: '#ba7952', depth: 2.6, height: 0, overhead: false },
  telephone: { color: '#a899c2', depth: 0, height: 6.2, overhead: true },
  water: { color: '#4f9fae', depth: 1.35, height: 0, overhead: false },
};
export const NETWORK_KINDS = Object.keys(NETWORKS) as NetworkKind[];
export interface NetworkEdge {
  id: string;
  kind: NetworkKind;
  from: Point2;
  to: Point2;
  fromHeight: number;
  toHeight: number;
  depth: number;
  height: number;
  diameterMm: number;
  length: number;
  road: string;
  status: 'normal' | 'maintenance';
  attributes: Record<string, string | number>;
  sample: boolean;
}
export interface NetworkNode {
  id: string;
  kind: NetworkKind;
  point: Point2;
  depth: number;
  height: number;
  connections: number;
  nodeType: NodeType;
  sample: boolean;
}
export interface NetworkData {
  edges: NetworkEdge[];
  nodes: NetworkNode[];
}

/** The database utility type as the map's drawing kind (stormwater draws like wastewater). */
export const kindOf = (value: unknown): NetworkKind => {
  const type = String(value || '').toUpperCase();
  return type === 'WATER' ? 'water' : type === 'WASTEWATER' || type === 'STORMWATER' ? 'sewer' : type === 'ELECTRICITY' ? 'electricity' : 'telephone';
};

/**
 * Outage analysis colours, read from the design tokens (tokens.css --network-*) so the 3D layer, the legend, the
 * dashboard and the embed share one source and follow the theme: broken parts in the damage red (red is reserved
 * for damage), parts cut off from every source muted gray, buildings without service violet, sources ivory, hover
 * gold. Read again when the theme changes (see onThemeChange).
 */
export type OutageColors = { broken: string; cutOff: string; noService: string; source: string; hover: string };
const OUTAGE_TOKENS: Record<keyof OutageColors, [string, string]> = {
  broken: ['--network-broken', '#cc2f2a'],
  cutOff: ['--network-cut-off', '#646a75'],
  noService: ['--network-no-service', '#7c3aed'],
  source: ['--network-source', '#f4f1e4'],
  hover: ['--network-hover', '#ffda68'],
};
export function outageColors(): OutageColors {
  const style = typeof document === 'undefined' ? null : getComputedStyle(document.documentElement);
  return Object.fromEntries(
    Object.entries(OUTAGE_TOKENS).map(([key, [token, fallback]]) => [key, style?.getPropertyValue(token).trim() || fallback]),
  ) as OutageColors;
}
/** Calls back when the theme (data-theme on <html>) changes; returns the unsubscribe function. */
export function onThemeChange(callback: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {};
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}
/** The analysis API's utility types in the order the panel lists them, with their drawing kind. */
export const UTILITY_TYPES = ['WATER', 'WASTEWATER', 'STORMWATER', 'ELECTRICITY', 'TELECOMMUNICATIONS'] as const;
export type UtilityType = (typeof UTILITY_TYPES)[number];
