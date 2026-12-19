import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeCitadel } from './citadel';

export type MosqueMetadata = {
  name: string;
  source_id: string;
  anchor_projected: [number, number];
  anchor_lonlat: [number, number];
  glb_bytes: number;
  sha256: string;
  triangles: number;
  bounds_local: number[][];
  voxel_replacements: Record<string, { file: string; start: number; count: number; sha256: string }[]>;
  provenance: { estimated: string; state: string };
};

export async function loadGrandMosque(origin: [number, number], signal: AbortSignal) {
  const response = await fetch('/grand-mosque/manifest.json', { signal });
  if (!response.ok) throw new Error(`Grand mosque metadata: HTTP ${response.status}. Run processing/grand_mosque/build.py`);
  const metadata = (await response.json()) as MosqueMetadata;
  if (metadata.source_id !== 'r71855' || !metadata.anchor_projected?.every(Number.isFinite) || !metadata.voxel_replacements)
    throw new Error('Invalid grand mosque registration');
  const asset = await fetch('/grand-mosque/mosque.glb', { signal });
  if (!asset.ok) throw new Error(`Grand mosque: HTTP ${asset.status}`);
  const buffer = await asset.arrayBuffer();
  if (buffer.byteLength !== metadata.glb_bytes) throw new Error('Grand mosque asset length mismatch');
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  if (Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') !== metadata.sha256)
    throw new Error('Grand mosque asset checksum mismatch');
  signal.throwIfAborted();
  const gltf = await new GLTFLoader().parseAsync(buffer, '/grand-mosque/');
  if (signal.aborted) {
    disposeCitadel(gltf.scene);
    signal.throwIfAborted();
  }
  gltf.scene.name = 'grand-mosque-historical-reference';
  gltf.scene.position.set(metadata.anchor_projected[0] - origin[0], 0, -(metadata.anchor_projected[1] - origin[1]));
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });
  return { root: gltf.scene, metadata, dispose: () => disposeCitadel(gltf.scene) };
}
