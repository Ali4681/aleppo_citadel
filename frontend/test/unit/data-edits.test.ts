/**
 * Data edits in the console and on the map: only allowed, changed fields are proposed; shapes are measured and checked
 * as the API does; and an approved footprint is re-voxelized in the browser (voxel-patch.ts) on the pipeline's grid.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DATA_EDIT_FIELDS, changedFields } from '@/components/console/edits/data-edit';
import { measure } from '@/components/console/edits/ShapePreview';
import { areaOf, ringCrossesItself } from '@/lib/map/road-draw';
import { buildCells, removeCells, voxelHeight } from '@/lib/map/voxel-patch';
import { DATA_EDIT_FIELDS as BACKEND_FIELDS } from '../../../backend/src/access/catalog';

describe('proposed changes', () => {
  it('lists the same editable fields as the API', () => {
    expect([...DATA_EDIT_FIELDS.building]).toEqual([...BACKEND_FIELDS.building!]);
    expect([...DATA_EDIT_FIELDS.road]).toEqual([...BACKEND_FIELDS.road!]);
  });

  it('keeps only allowed fields that changed, and never blanks a required column', () => {
    const record = { name: 'Khan', nameAr: 'خان', levels: 2, heightMeters: '6.00', use: 'RESIDENTIAL', damagePercent: 10, repairCost: 5 };
    const proposed = { name: 'Khan', nameAr: 'خان الوزير', levels: 3, heightMeters: 6, use: null, damagePercent: 90, repairCost: 1 };
    expect(changedFields('building', proposed, record)).toEqual({ nameAr: 'خان الوزير', levels: 3 });
  });
});

describe('shapes', () => {
  // About 11 × 11 m at Aleppo's latitude.
  const square = {
    type: 'MultiPolygon',
    coordinates: [
      [
        [
          [37.16, 36.199],
          [37.160123, 36.199],
          [37.160123, 36.1990992],
          [37.16, 36.1990992],
          [37.16, 36.199],
        ],
      ],
    ],
  };
  it('measures a footprint in m² and a line in m', () => {
    expect(measure(square)).toBeGreaterThan(105);
    expect(measure(square)).toBeLessThan(125);
    expect(
      measure({
        type: 'LineString',
        coordinates: [
          [37.16, 36.199],
          [37.16, 36.2],
        ],
      }),
    ).toBeCloseTo(111.2, 0);
  });

  it('finds a footprint that crosses itself, as the API refuses it', () => {
    const box = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 10 },
      { x: 0, z: 10 },
    ];
    expect(areaOf(box)).toBe(100);
    expect(ringCrossesItself(box)).toBe(false);
    expect(ringCrossesItself([box[0], box[2], box[1], box[3]])).toBe(true);
  });
});

describe('re-voxelizing one building', () => {
  const S = 2;
  const footprint = (x0: number, z0: number, x1: number, z1: number) => [
    [
      { x: x0, z: z0 },
      { x: x1, z: z0 },
      { x: x1, z: z1 },
      { x: x0, z: z1 },
    ],
  ];

  it('uses the pipeline height rule: height, else floors × 3 m, else 6 m, rounded up to whole voxels', () => {
    expect(voxelHeight(2, 7, 5)).toBe(8);
    expect(voxelHeight(2, null, 3)).toBe(10);
    expect(voxelHeight(2, null, null)).toBe(6);
    expect(voxelHeight(5, 1, null)).toBe(5);
  });

  it('fills the cells whose centre lies inside the footprint, extruded to the height', () => {
    const { geometry, cells } = buildCells([footprint(0, 0, 6, 4)], S, 8, null, true);
    expect(cells).toBe(6); // 3 × 2 cells
    const position = geometry.getAttribute('position');
    const ys = Array.from({ length: position.count }, (_, i) => position.getY(i));
    expect(Math.max(...ys)).toBe(8);
    expect(geometry.getAttribute('color')).toBeTruthy();
  });

  it('removes the old building’s triangles from a chunk and leaves its neighbour', () => {
    const old = buildCells([footprint(0, 0, 4, 4)], S, 6, null, false).geometry;
    const neighbour = buildCells([footprint(4, 0, 8, 4)], S, 6, null, false).geometry;
    const merged = new THREE.BufferGeometry();
    const a = old.getAttribute('position').array as Float32Array,
      b = neighbour.getAttribute('position').array as Float32Array;
    merged.setAttribute('position', new THREE.BufferAttribute(Float32Array.from([...a, ...b]), 3));
    const mesh = new THREE.Mesh(merged);
    const { removed } = removeCells([mesh], [footprint(0, 0, 4, 4)], S);
    expect(removed).toBe(a.length / 9);
    // The neighbour's triangles still have area.
    const array = merged.getAttribute('position').array as Float32Array;
    const area = (i: number) => {
      const p = new THREE.Vector3().fromArray(array, i),
        q = new THREE.Vector3().fromArray(array, i + 3),
        r = new THREE.Vector3().fromArray(array, i + 6);
      return q.sub(p).cross(r.sub(p)).length();
    };
    for (let i = a.length; i < array.length; i += 9) expect(area(i)).toBeGreaterThan(0);
    for (let i = 0; i < a.length; i += 9) expect(area(i)).toBe(0);
  });
});
