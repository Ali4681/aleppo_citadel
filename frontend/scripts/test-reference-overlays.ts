import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { referenceElevation, referenceMatrix } from '../src/lib/map/reference-frame';
import type { FeatureCollection } from '../src/lib/map/types';
import type { ReferenceManifest } from '../src/lib/map/reference-frame';

const manifest = JSON.parse(await readFile('public/map-overlays/manifest.json', 'utf8')) as ReferenceManifest;
const source = JSON.parse(await readFile('public/old/details.geojson', 'utf8')) as FeatureCollection;
const roads = JSON.parse(await readFile('public/old/roads.geojson', 'utf8')) as FeatureCollection;
const meta = manifest.reference_meta;
assert(manifest.registration.max_error_metres < 0.25);
for (const size of ['1', '2', '5']) {
  const city = JSON.parse(await readFile(`public/aleppo-model-${size}m/manifest.json`, 'utf8'));
  const matrix = referenceMatrix(manifest.registration.matrix, city.origin);
  const lon = 37.162874416412485,
    lat = 36.199409427556574;
  const point = new THREE.Vector3((lon - meta.lon0) * meta.kx, 17, -(lat - meta.lat0) * meta.ky).applyMatrix4(matrix);
  assert(Math.abs(point.x - (334833.4480509378 - city.origin[0])) < 0.25);
  assert(Math.abs(point.z + (4007630.4205664294 - city.origin[1])) < 0.25);
  assert.equal(point.y, 17);
  assert.equal(manifest.presets[size].chunks.length, city.chunks.length);
  for (const chunk of manifest.presets[size].chunks) {
    assert.equal((await readFile(`public/map-overlays/${chunk.colors}`)).byteLength, chunk.vertices * 3);
  }
}
// The utility networks are no longer generated here: backend/prisma/seed-networks.ts writes them (17,206 segments,
// 16,891 nodes) and backend/src/networks/networks.spec.ts tests the generator.
console.log('Reference overlays passed: 3 metric frames, 378 colour chunks.');
