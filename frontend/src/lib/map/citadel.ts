import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyCitadelAppearance, type CitadelAppearance } from './citadel-appearance';

export type CitadelVariant = 'enhanced' | 'original' | 'scan-overview' | 'scan-detail' | 'scan-full';
export type CitadelMetadata = {
  source_kind?: string;
  source_author?: string;
  asset: string;
  anchor_projected: [number, number];
  anchor_lonlat: [number, number];
  triangles: number;
  mesh_count: number;
  glb_bytes: number;
  accuracy: string;
  bounds_local: [[number, number, number], [number, number, number]];
  voxel_replacements: Record<string, { file: string; start: number; count: number; source_id: string }[]>;
  landmark_positions: { source_id: string; position: [number, number, number] }[];
  sha256?: string;
  presentation?: { version: number; variant: 'enhanced'; geometry_unchanged: boolean; current_condition_verified: boolean; appearance?: CitadelAppearance };
  crs?: string;
  focus_local?: [number, number, number];
  detail_focus_local?: [number, number, number];
  capture_date_reported_by_author?: string;
  source_triangles?: number;
  registration?: { boundary_rms_metres: number; lower_tower_check_metres: number };
};

export function disposeCitadel(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>(),
    textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    const list = Array.isArray(object.material) ? object.material : [object.material];
    list.forEach((material) => {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    });
  });
  textures.forEach((texture) => {
    const bitmap = texture.source?.data;
    if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
    texture.dispose();
  });
  materials.forEach((material) => material.dispose());
}

export async function loadCitadel(
  origin: [number, number],
  signal: AbortSignal,
  variant: CitadelVariant = 'enhanced',
): Promise<{ root: THREE.Group; metadata: CitadelMetadata; variant: CitadelVariant }> {
  if (variant.startsWith('scan-')) {
    const { loadLocalScan } = await import('./citadel-scan');
    return loadLocalScan(origin, signal, variant);
  }
  const response = await fetch(variant === 'enhanced' ? '/citadel/enhanced.json' : '/citadel/citadel.json', { signal });
  if (variant === 'enhanced' && response.status === 404) return loadCitadel(origin, signal, 'original');
  if (!response.ok) throw new Error(`Citadel metadata: HTTP ${response.status}. Regenerate with processing/citadel/build.py.`);
  const metadata = (await response.json()) as CitadelMetadata;
  if (
    !metadata.anchor_projected?.every(Number.isFinite) ||
    metadata.anchor_projected.length !== 2 ||
    !/^(citadel|enhanced-[a-f0-9]{12})\.glb$/.test(metadata.asset)
  )
    throw new Error('Invalid citadel geographic metadata');
  const asset = await fetch(`/citadel/${metadata.asset}`, { signal });
  if (!asset.ok) throw new Error(`Citadel geometry: HTTP ${asset.status}`);
  const buffer = await asset.arrayBuffer();
  if (buffer.byteLength !== metadata.glb_bytes) throw new Error('Citadel asset size does not match metadata');
  if (metadata.sha256) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const hash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
    if (hash !== metadata.sha256) throw new Error('Citadel asset checksum does not match metadata');
  }
  const gltf = await new GLTFLoader().parseAsync(buffer, '/citadel/');
  if (signal.aborted) {
    disposeCitadel(gltf.scene);
    throw new DOMException('Aborted', 'AbortError');
  }
  gltf.scene.name = 'realistic-citadel';
  gltf.scene.position.set(metadata.anchor_projected[0] - origin[0], 0, -(metadata.anchor_projected[1] - origin[1]));
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.anisotropy = 4;
        if (variant === 'enhanced' && material instanceof THREE.MeshStandardMaterial) {
          material.normalScale.setScalar(material.name === 'earth' ? 0.22 : 0.6);
          material.aoMapIntensity = 0.55;
          if (metadata.presentation?.appearance) applyCitadelAppearance(material, metadata.presentation.appearance);
        }
      }
    }
  });
  return { root: gltf.scene, metadata, variant };
}
