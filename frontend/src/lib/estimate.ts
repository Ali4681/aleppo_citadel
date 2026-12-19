/** The server's repair-cost ESTIMATE (backend src/estimate/estimate.math.ts). Advice only; never the official cost. */
export type EstimateInputs = {
  formulaVersion: number;
  configVersion: number;
  currency: string;
  placeholder: boolean;
  area: { value: number; source: 'record' | 'geometry' | 'proposedGeometry'; assumed: boolean };
  floors: { value: number; source: 'assessment' | 'record' | 'default'; assumed: boolean };
  damage: { percent: number; level: string; source: 'assessment' | 'record'; ratio: number; ratioLow: number; ratioHigh: number; assumed: boolean };
  unitCost: { value: number; assumed: boolean };
  usage: { use: string; factor: number; assumed: boolean };
  heritage: { protected: boolean; factor: number };
};
/** Building uses in the order the cost-estimate settings list their factors. */
export const BUILDING_USES = [
  'HEALTHCARE',
  'EDUCATIONAL',
  'RELIGIOUS',
  'GOVERNMENT',
  'CULTURAL',
  'RESIDENTIAL',
  'MIXED_USE',
  'COMMERCIAL',
  'INDUSTRIAL',
  'STORAGE',
  'OTHER',
] as const;

export type Estimate = { low: number; high: number; point: number; currency: string; version: number | null; inputs: EstimateInputs | null };
export type EstimateResult = { available: true; estimate: Estimate } | { available: false; missing: string[] };
/** GET /cost-estimates/buildings/:id */
export type BuildingEstimate = {
  buildingId: string;
  official: { amount: number; currency: string } | null;
  estimate: Estimate | null;
  available?: boolean;
  missing?: string[];
  assessment?: { id: string; status: string; submittedAt: string | null; author: { id: string; name: string } };
};
export type EstimateConfig = {
  version: number;
  placeholder: boolean;
  currency: string;
  unitCostPerSqm: number;
  usageFactors: Record<string, number>;
  heritageFactor: number;
  normalFactor: number;
  updatedAt: string | null;
  updatedBy: string | null;
};
export const ESTIMATE_LIMITS = { unitCost: { min: 1, max: 100_000 }, factor: { min: 0.1, max: 10 } } as const;
