export type CafePlacement = {
  source_id: string;
  ground: number;
  target_legacy: [number, number];
  target_projected: [number, number];
  delta_scene: [number, number, number];
  presets: Record<string, { file: string; start: number; count: number; sha256: string }[]>;
};

export async function readCafePlacement(signal: AbortSignal): Promise<CafePlacement> {
  const response = await fetch('/citadel/cafe-placement.json', { signal });
  if (!response.ok) throw new Error(`Cafe placement: HTTP ${response.status}. Run processing/correct_cafe_placement.py`);
  const data = (await response.json()) as CafePlacement;
  if (data.source_id !== 'w1095630265' || !data.target_legacy?.every(Number.isFinite) || !data.delta_scene?.every(Number.isFinite) || !data.presets)
    throw new Error('Invalid cafe display placement');
  return data;
}
