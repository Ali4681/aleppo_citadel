import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { disposeCitadel, type CitadelMetadata, type CitadelVariant } from './citadel';

export type ScanQuality = 'overview' | 'detail' | 'full';
export type ScanFootprint = { mask: string; width: number; height: number; bounds_local: [number, number, number, number]; protected_neighbour_ids: string[] };
export type ScanManifest = CitadelMetadata & {
  source_triangles: number;
  source_meshes: number;
  source_bytes: number;
  capture_date_reported_by_author: string;
  variants: Record<ScanQuality, { file: string; bytes: number; sha256: string; triangles: number; meshes: number }>;
  registration: { boundary_rms_metres: number; lower_tower_check_metres: number };
  footprint: ScanFootprint;
  focus_local: [number, number, number];
  detail_focus_local: [number, number, number];
};

const buffers = new Map<string, Promise<ArrayBuffer>>();
let metadata: Promise<ScanManifest> | undefined;
/** One request per content-addressed resource; the three local LODs total < 96 MB. */
export function readScanBuffer(file: string) {
  if (!/^(citadel-(overview|detail|full)-[a-f0-9]{12}\.glb|footprint-[a-f0-9]{12}\.bin)$/.test(file)) throw new Error('Invalid local scan resource');
  let entry = buffers.get(file);
  if (!entry) {
    entry = fetch('/citadel-scan/' + file).then(async (response) => {
      if (!response.ok) throw new Error(`Local citadel: HTTP ${response.status}`);
      return response.arrayBuffer();
    });
    buffers.set(file, entry);
    entry.catch(() => buffers.delete(file));
  }
  return entry;
}

export async function loadLocalScan(origin: [number, number], signal: AbortSignal, variant: CitadelVariant) {
  const quality = variant.replace('scan-', '') as ScanQuality;
  if (!['overview', 'detail', 'full'].includes(quality)) throw new Error('Unknown local scan quality');
  if (!metadata) {
    metadata = fetch('/citadel-scan/manifest.json').then(async (response) => {
      if (!response.ok) throw new Error(`Local citadel manifest: HTTP ${response.status}`);
      return response.json() as Promise<ScanManifest>;
    });
    metadata.catch(() => {
      metadata = undefined;
    });
  }
  const source = await metadata;
  if (source.crs !== 'EPSG:32637' || source.source_kind !== 'local_scan' || !source.anchor_projected.every(Number.isFinite))
    throw new Error('Invalid local scan registration');
  const selected = source.variants[quality],
    binary = await readScanBuffer(selected.file);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (binary.byteLength !== selected.bytes) throw new Error('Local scan byte count mismatch');
  const digest = await crypto.subtle.digest('SHA-256', binary);
  if (Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('') !== selected.sha256) throw new Error('Local scan checksum mismatch');
  const gltf = await new GLTFLoader().parseAsync(binary, '/citadel-scan/');
  if (signal.aborted) {
    disposeCitadel(gltf.scene);
    throw new DOMException('Aborted', 'AbortError');
  }
  gltf.scene.name = 'local-citadel-scan';
  gltf.scene.position.set(source.anchor_projected[0] - origin[0], 0, -(source.anchor_projected[1] - origin[1]));
  gltf.scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = false;
      object.receiveShadow = false;
      const list = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of list) {
        material.toneMapped = false;
        material.userData.originalScanColours = true;
      }
    }
  });
  const result: ScanManifest = {
    ...source,
    asset: selected.file,
    glb_bytes: selected.bytes,
    sha256: selected.sha256,
    triangles: selected.triangles,
    mesh_count: selected.meshes,
  };
  return { root: gltf.scene, metadata: result, variant };
}

export async function createScanSurfaceMask(source: ScanManifest, origin: [number, number], signal: AbortSignal) {
  const record = source.footprint,
    binary = await readScanBuffer(record.mask);
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  if (binary.byteLength !== record.width * record.height) throw new Error('Invalid local scan coverage mask');
  const texture = new THREE.DataTexture(new Uint8Array(binary), record.width, record.height, THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  const [west, south, east, north] = record.bounds_local;
  const x = source.anchor_projected[0] - origin[0],
    z = -(source.anchor_projected[1] - origin[1]);
  const bounds = new THREE.Vector4(west + x, south + z, east - west, north - south);
  const enabled = { value: 1 };
  const attached = new Set<THREE.Material>();
  function attach(material: THREE.Material) {
    if (attached.has(material)) return;
    attached.add(material);
    const previous = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.localScanCoverage = { value: texture };
      shader.uniforms.localScanBounds = { value: bounds };
      shader.uniforms.localScanEnabled = enabled;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 localScanXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nlocalScanXZ=(modelMatrix*vec4(transformed,1.)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec2 localScanXZ;uniform sampler2D localScanCoverage;uniform vec4 localScanBounds;uniform float localScanEnabled;',
        )
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
        vec2 scanUV=(localScanXZ-localScanBounds.xy)/localScanBounds.zw;
        if(localScanEnabled>.5&&all(greaterThanEqual(scanUV,vec2(0.)))&&all(lessThanEqual(scanUV,vec2(1.)))&&texture2D(localScanCoverage,scanUV).r>.5)discard;`,
        );
    };
    material.customProgramCacheKey = () => key + '-local-scan-surface-v1';
    material.needsUpdate = true;
  }
  return {
    attach,
    setEnabled: (value: boolean) => {
      enabled.value = value ? 1 : 0;
    },
    dispose: () => texture.dispose(),
  };
}
