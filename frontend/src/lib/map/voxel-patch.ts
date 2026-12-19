/**
 * Re-voxelizes one building in the browser after a data edit is approved, so the 3D view shows the approved footprint
 * and height at once, without regenerating the city. The pipeline (processing/aleppo) writes each building's surface
 * separately, on a global grid aligned to the voxel size (scene x = easting − origin, z = origin − northing, with the
 * origin a multiple of the voxel size), and a cell belongs to a building when its centre lies inside the footprint.
 *
 * 1. The building's old triangles are removed from the merged chunk buffers: each triangle is attributed to the cell
 *    it covers (a roof triangle to the cell under it, a wall to the cell on its inner side), and collapsed when that
 *    cell's centre lies inside the old footprint. Its colour is kept for the new block.
 * 2. The new footprint is rasterized with the same centre rule and extruded to the pipeline's height rule
 *    (ceil(height / size) × size, at least one voxel), as one small mesh with the city's material.
 * The database keeps the approved geometry; the next full rebuild of the model uses it.
 */
import * as THREE from 'three';
import type { Scene2 } from './road-draw';

export type ScenePolygon = Scene2[][];

/** Even-odd point in polygon over every ring of every polygon (holes included). */
function inside(polygons: ScenePolygon[], x: number, z: number) {
  let result = false;
  for (const polygon of polygons)
    for (const ring of polygon)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i],
          b = ring[j];
        if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) result = !result;
      }
  return result;
}

function bounds(polygons: ScenePolygon[]) {
  let minX = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxZ = -Infinity;
  for (const polygon of polygons)
    for (const ring of polygon)
      for (const p of ring) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minZ = Math.min(minZ, p.z);
        maxZ = Math.max(maxZ, p.z);
      }
  return { minX, minZ, maxX, maxZ };
}

/** Height of the voxel column for a building, as the pipeline assigns it (heights.py): height, else floors × 3 m, else 6 m. */
export function voxelHeight(size: number, heightMeters: number | null | undefined, levels: number | null | undefined) {
  const metres = heightMeters && heightMeters > 0 ? heightMeters : levels && levels > 0 ? levels * 3 : 6;
  return Math.max(size, Math.ceil(Math.min(metres, 300) / size) * size);
}

/**
 * Collapses the triangles of the cells inside `polygons` in the chunk meshes. Returns how many were removed and the
 * average colour of the removed roofs (0..1 RGB), or null when the meshes have no colours.
 */
export function removeCells(meshes: THREE.Mesh[], polygons: ScenePolygon[], size: number) {
  const box = bounds(polygons);
  if (!Number.isFinite(box.minX)) return { removed: 0, color: null as [number, number, number] | null };
  let removed = 0;
  const colour = [0, 0, 0];
  let coloured = 0;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3(),
    n = new THREE.Vector3();
  for (const mesh of meshes) {
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!position || geometry.index) continue;
    const array = position.array as Float32Array;
    const colors = geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
    // The winding of the chunk (outward normals point up on roofs), from its first roof.
    let sign = 0;
    for (let i = 0; i < array.length && !sign; i += 9) {
      a.fromArray(array, i);
      b.fromArray(array, i + 3);
      c.fromArray(array, i + 6);
      n.subVectors(b, a).cross(c.clone().sub(a));
      if (Math.abs(n.y) > 1e-6 && Math.abs(n.x) < 1e-6 && Math.abs(n.z) < 1e-6 && a.y > 0.01) sign = Math.sign(n.y);
    }
    if (!sign) sign = 1;
    let changed = false;
    for (let i = 0; i < array.length; i += 9) {
      const cx = (array[i] + array[i + 3] + array[i + 6]) / 3,
        cz = (array[i + 2] + array[i + 5] + array[i + 8]) / 3;
      if (cx < box.minX - size || cx > box.maxX + size || cz < box.minZ - size || cz > box.maxZ + size) continue;
      a.fromArray(array, i);
      b.fromArray(array, i + 3);
      c.fromArray(array, i + 6);
      n.subVectors(b, a).cross(c.sub(a));
      const length = n.length();
      if (!length) continue; // already collapsed
      n.multiplyScalar(sign / length);
      // A wall belongs to the cell on its inner side; a roof to the cell under it.
      const ox = Math.abs(n.y) > 0.5 ? cx : cx - n.x * (size / 2),
        oz = Math.abs(n.y) > 0.5 ? cz : cz - n.z * (size / 2);
      const centreX = (Math.floor(ox / size) + 0.5) * size,
        centreZ = (Math.floor(oz / size) + 0.5) * size;
      if (!inside(polygons, centreX, centreZ)) continue;
      if (colors && n.y > 0.5) {
        colour[0] += colors.getX(i / 3);
        colour[1] += colors.getY(i / 3);
        colour[2] += colors.getZ(i / 3);
        coloured++;
      }
      // Zero-area triangle: nothing is drawn, and the buffer keeps its layout.
      for (const k of [3, 6]) {
        array[i + k] = array[i];
        array[i + k + 1] = array[i + 1];
        array[i + k + 2] = array[i + 2];
      }
      removed++;
      changed = true;
    }
    if (changed) position.needsUpdate = true;
  }
  return { removed, color: coloured ? (colour.map((value) => value / coloured) as [number, number, number]) : null };
}

/** The new building as voxels: the cells whose centre lies inside the footprint, extruded to `height`. */
export function buildCells(polygons: ScenePolygon[], size: number, height: number, color: [number, number, number] | null, withColors: boolean) {
  const box = bounds(polygons);
  const cells = new Set<string>();
  if (Number.isFinite(box.minX))
    for (let ix = Math.floor(box.minX / size); ix <= Math.floor(box.maxX / size); ix++)
      for (let iz = Math.floor(box.minZ / size); iz <= Math.floor(box.maxZ / size); iz++)
        if (inside(polygons, (ix + 0.5) * size, (iz + 0.5) * size)) cells.add(`${ix},${iz}`);
  // A footprint smaller than one cell still gets one block at its centre (as the pipeline's minimum).
  if (!cells.size && Number.isFinite(box.minX)) cells.add(`${Math.floor((box.minX + box.maxX) / 2 / size)},${Math.floor((box.minZ + box.maxZ) / 2 / size)}`);
  const positions: number[] = [];
  const quad = (corners: [number, number, number][], outward: [number, number, number]) => {
    const [p0, p1, p2] = corners;
    const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
      v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const order = normal[0] * outward[0] + normal[1] * outward[1] + normal[2] * outward[2] >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const index of order) positions.push(...corners[index]);
  };
  for (const key of cells) {
    const [ix, iz] = key.split(',').map(Number);
    const x0 = ix * size,
      x1 = x0 + size,
      z0 = iz * size,
      z1 = z0 + size;
    quad(
      [
        [x0, height, z0],
        [x0, height, z1],
        [x1, height, z1],
        [x1, height, z0],
      ],
      [0, 1, 0],
    );
    if (!cells.has(`${ix + 1},${iz}`))
      quad(
        [
          [x1, 0, z0],
          [x1, 0, z1],
          [x1, height, z1],
          [x1, height, z0],
        ],
        [1, 0, 0],
      );
    if (!cells.has(`${ix - 1},${iz}`))
      quad(
        [
          [x0, 0, z1],
          [x0, 0, z0],
          [x0, height, z0],
          [x0, height, z1],
        ],
        [-1, 0, 0],
      );
    if (!cells.has(`${ix},${iz + 1}`))
      quad(
        [
          [x1, 0, z1],
          [x0, 0, z1],
          [x0, height, z1],
          [x1, height, z1],
        ],
        [0, 0, 1],
      );
    if (!cells.has(`${ix},${iz - 1}`))
      quad(
        [
          [x0, 0, z0],
          [x1, 0, z0],
          [x1, height, z0],
          [x0, height, z0],
        ],
        [0, 0, -1],
      );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  if (withColors) {
    const rgb = (color ?? [0.78, 0.74, 0.66]).map((value) => Math.round(value * 255));
    const colors = new Uint8Array(positions.length);
    for (let i = 0; i < colors.length; i += 3) colors.set(rgb, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, cells: cells.size };
}

/**
 * Keeps the re-voxelized buildings of one map: patch() removes the old footprint's voxels (the original and any
 * earlier patch) and draws the new one; the patches are disposed with the map.
 */
export function createVoxelPatcher(options: { meshes: () => THREE.Mesh[]; size: number; requestDraw: () => void; onCount?: (count: number) => void }) {
  const patches = new Map<string, THREE.Mesh>();
  return {
    patch(key: string, before: ScenePolygon[], after: ScenePolygon[], height: number) {
      const meshes = options.meshes();
      const parent = meshes[0]?.parent;
      if (!parent) return false;
      const { color } = removeCells(meshes, before, options.size);
      const previous = patches.get(key);
      const kept = previous ? (previous.userData.color as [number, number, number] | null) : null;
      if (previous) {
        previous.removeFromParent();
        previous.geometry.dispose();
      }
      const withColors = Boolean(meshes[0].geometry.getAttribute('color'));
      const { geometry } = buildCells(after, options.size, height, color ?? kept, withColors);
      const mesh = new THREE.Mesh(geometry, meshes[0].material);
      mesh.name = `voxel-patch:${key}`;
      mesh.userData.color = color ?? kept;
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      patches.set(key, mesh);
      options.onCount?.(patches.size);
      options.requestDraw();
      return true;
    },
    dispose() {
      for (const mesh of patches.values()) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
      }
      patches.clear();
    },
  };
}
