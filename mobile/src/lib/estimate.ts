/**
 * The server's repair-cost ESTIMATE (backend src/estimate/estimate.math.ts). Advice only: the official cost is set by
 * the cost estimator. Money goes through lib/money.ts.
 */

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
export type Estimate = { low: number; high: number; point: number; currency: string; version: number | null; inputs: EstimateInputs };
export type EstimateResult = { available: true; estimate: Estimate } | { available: false; missing: string[] };

/** The estimate in an assessment response (`estimate` when the server added it, else from the raw columns). */
export function estimateFromServer(server: Record<string, unknown> | null | undefined): EstimateResult | null {
  if (!server) return null;
  const given = server.estimate as EstimateResult | null | undefined;
  if (given && typeof given === 'object' && 'available' in given) return given;
  if (server.estimatedCost == null) return null;
  const inputs = server.estimateInputs as EstimateInputs;
  return {
    available: true,
    estimate: {
      low: Number(server.estimatedCostLow),
      high: Number(server.estimatedCostHigh),
      point: Number(server.estimatedCost),
      currency: inputs?.currency ?? 'USD',
      version: (server.estimateVersion as number) ?? null,
      inputs,
    },
  };
}
