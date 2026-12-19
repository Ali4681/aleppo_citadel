import { MODEL_ORIGIN, toLocal, utm37ToWgs84, wgs84ToUtm37 } from './geo.js';
import { MeshData } from './mesh.js';
import { buildingColor, damageColor, HISTORIC_DAMAGE_COLOR, linearColor, shade } from './palette.js';
import { buildingHeight, surface, voxelize } from './voxel.js';
import { escapeXml, hash52, nodeTags, OsmDocument, osmRef, segmentTags } from './osm-writer.js';
import { exportDate, exportFileName } from './exports.service.js';

/** The bake's shade() hash in Python's arithmetic (unbounded integers, then & 0xffffffff), with BigInt. */
function pythonTone(osmId: string) {
  let x = BigInt(osmId.replace(/\D/g, '') || '0') & 0xffffffffn;
  for (let i = 0; i < 2; i++) x = ((x ^ (x >> 16n)) * 0x45d9f3bn) & 0xffffffffn;
  const r = Number(x ^ (x >> 16n)) / 4294967296;
  return r < 0.45 ? '#d9cdb3' : r < 0.8 ? '#cdbb98' : r < 0.95 ? '#bda781' : '#a68c73';
}

describe('exports: geometry', () => {
  it('projects to the model frame and back', () => {
    const [lon, lat] = utm37ToWgs84(...MODEL_ORIGIN);
    const [e, n] = wgs84ToUtm37(lon, lat);
    expect(e).toBeCloseTo(MODEL_ORIGIN[0], 3);
    expect(n).toBeCloseTo(MODEL_ORIGIN[1], 3);
    for (const value of toLocal(lon, lat)) expect(value).toBeCloseTo(0, 3);
  });

  it('heights: measured, then 3 m per floor, then 6 m', () => {
    expect(buildingHeight(20, 2)).toBe(20);
    expect(buildingHeight(null, 4)).toBe(12);
    expect(buildingHeight(null, null)).toBe(6);
  });

  it('voxelizes by cell centres, keeps courtyards open and drops sub-voxel footprints', () => {
    const square = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ];
    // A 10 × 10 m block with a 5 × 5 m courtyard, 2 m cells (centres 1, 3, …, 9): 25 cells minus the 3 × 3 inside it.
    const block = voxelize([[square(0, 0, 10, 10), square(2.5, 2.5, 7.5, 7.5)]], 7, 2);
    expect(block.cells.length).toBe(16);
    expect(block.layers).toBe(4); // ceil(7 / 2)
    expect(voxelize([[square(0.1, 0.1, 0.4, 0.4)]], 6, 1).cells).toEqual([]);
  });

  it('the surface is a closed shell over the ground: roofs merge into rectangles, walls face outwards', () => {
    const box = voxelize(
      [
        [
          [
            [0, 0],
            [6, 0],
            [6, 4],
            [0, 4],
            [0, 0],
          ],
        ],
      ],
      6,
      2,
    );
    const mesh = surface(box);
    // One roof rectangle and four walls (no floor): 5 quads.
    expect(mesh.indices.length / 6).toBe(5);
    // Every wall normal points away from the centre (x 3, z −2).
    for (let v = 0; v < mesh.vertexCount; v += 4) {
      const n = mesh.normals.slice(v * 3, v * 3 + 3),
        p = mesh.positions.slice(v * 3, v * 3 + 3);
      if (n[1] !== 0) continue;
      expect((p[0] - 3) * n[0] + (p[2] + 2) * n[2]).toBeGreaterThan(0);
    }
  });

  it('quads wind counter-clockwise around their normal', () => {
    const mesh = new MeshData();
    mesh.quad([0, 0, 0], [0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 1, 0]);
    const [a, b, c] = [0, 1, 2].map((i) => mesh.positions.slice(mesh.indices[i] * 3, mesh.indices[i] * 3 + 3));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    expect(u[2] * v[0] - u[0] * v[2]).toBeGreaterThan(0); // cross(u, v).y
  });
});

describe('exports: colours match the map', () => {
  it('shade() picks the same sand tone as the Python bake', () => {
    for (const id of ['30599722', '315851701', '4935931', '71855', '1141831071', '0', '4294967295', '99999999999'])
      expect(shade({ osm_id: id }), id).toBe(pythonTone(id));
  });

  it('worship, market and fortification override the tone; ruins are the historic gray; a supplied colour wins otherwise', () => {
    expect(shade({ osm_id: '1', amenity: 'place_of_worship' })).toBe('#ece7d9');
    expect(shade({ osm_id: '1', shop: 'bakery' })).toBe('#c5b28d');
    expect(shade({ osm_id: '1', historic: 'castle' })).toBe('#b9b2a2');
    expect(shade({ osm_id: '1', building: 'ruins', 'building:colour': '#123456' })).toBe(HISTORIC_DAMAGE_COLOR.toLowerCase());
    expect(shade({ osm_id: '1', 'building:colour': '#CDA577' })).toBe('#cda577');
  });

  it('damage colours: recorded damage first (when on), then the chosen colour, then the palette', () => {
    expect(damageColor(0)).toBeNull();
    expect(damageColor(100)).toBe('#5c0b0b');
    expect(damageColor(1)).toBe('#f4a6a0');
    const input = { tags: { osm_id: '1' }, damagePercent: 50, displayColor: '#00ff00' };
    expect(buildingColor(input, true)).toBe('#cc2f2a');
    expect(buildingColor(input, false)).toBe('#00ff00');
    expect(buildingColor({ ...input, displayColor: null }, false)).toBe(pythonTone('1'));
  });

  it('glTF colours are linear', () => {
    expect(linearColor('#ffffff')).toEqual([1, 1, 1, 1]);
    expect(linearColor('#808080')[0]).toBeCloseTo(0.2158, 3);
  });
});

describe('exports: OSM XML', () => {
  it('escapes the five special characters and removes control characters', () => {
    expect(escapeXml(`a & b < c > d " e ' f\u0001\u0008g\u000b`)).toBe('a &amp; b &lt; c &gt; d &quot; e &apos; fg');
    expect(escapeXml('سوق المدينة')).toBe('سوق المدينة');
  });

  it('reads OSM references from external IDs', () => {
    expect(osmRef('way/4935931')).toEqual({ type: 'way', id: 4935931 });
    expect(osmRef('relation/71855')).toEqual({ type: 'relation', id: 71855 });
    expect(osmRef('w12')).toEqual({ type: 'way', id: 12 });
    expect(osmRef('b2c0…')).toBeNull();
  });

  it('negative IDs are stable and shared points are written once', () => {
    expect(hash52('node:1')).toBe(hash52('node:1'));
    expect(hash52('node:1')).not.toBe(hash52('node:2'));
    expect(hash52('x')).toBeLessThan(2 ** 52);
    const build = () => {
      const doc = new OsmDocument();
      const ring = [
        [37.1, 36.2],
        [37.1001, 36.2],
        [37.1001, 36.2001],
        [37.1, 36.2],
      ];
      doc.area({ type: 'Polygon', coordinates: [ring] }, { building: 'yes' }, 'a', 'way/5');
      doc.area({ type: 'Polygon', coordinates: [ring.map(([x, y]) => [x + 0.0001, y])] }, { building: 'yes' }, 'b', null);
      return [...doc.chunks({ generatedAt: 'now', description: 'd' })].join('');
    };
    const xml = build();
    expect(build()).toBe(xml);
    // Ring 1 has 3 distinct points; ring 2 (shifted 0.0001° east) shares one of them: 5 nodes in all.
    expect(xml.match(/<node /g)).toHaveLength(5);
    expect(xml).toContain('<way id="5" version="1">');
    expect(xml).toMatch(/<way id="-\d+">/);
    expect(xml).toContain('upload="never"');
  });

  it('a building with a courtyard becomes a multipolygon relation keeping its OSM relation ID', () => {
    const doc = new OsmDocument();
    const outer = [
        [0, 0],
        [0.001, 0],
        [0.001, 0.001],
        [0, 0.001],
        [0, 0],
      ],
      inner = [
        [0.0004, 0.0004],
        [0.0006, 0.0004],
        [0.0006, 0.0006],
        [0.0004, 0.0004],
      ];
    doc.area({ type: 'MultiPolygon', coordinates: [[outer, inner]] }, { building: 'yes' }, 'm', 'relation/71855');
    const xml = [...doc.chunks({ generatedAt: 'now', description: 'd' })].join('');
    expect(xml).toContain('<relation id="71855" version="1">');
    expect(xml).toContain('role="outer"');
    expect(xml).toContain('role="inner"');
    expect(xml).toContain('<tag k="type" v="multipolygon"/>');
  });

  it('utility tags follow OSM conventions', () => {
    const base = {
      id: 'i',
      externalId: null,
      networkName: 'n',
      status: 'ACTIVE',
      condition: 'GOOD',
      district: null,
      geometry: null,
      depthMeters: 1,
      diameterMm: 200,
      voltageKv: null,
      material: null,
      attributes: {},
      sample: true,
    };
    expect(segmentTags({ ...base, utilityType: 'WATER', assetKind: 'PIPE' })).toMatchObject({
      man_made: 'pipeline',
      substance: 'water',
      location: 'underground',
      'aleppo:sample': 'yes',
    });
    expect(segmentTags({ ...base, utilityType: 'STORMWATER', assetKind: 'PIPE' })).toMatchObject({ substance: 'rainwater' });
    expect(segmentTags({ ...base, utilityType: 'ELECTRICITY', assetKind: 'OVERHEAD_LINE', attributes: { voltageV: 400 } })).toMatchObject({
      power: 'minor_line',
      voltage: 400,
    });
    expect(segmentTags({ ...base, utilityType: 'ELECTRICITY', assetKind: 'CABLE', voltageKv: 66 })).toMatchObject({
      power: 'cable',
      location: 'underground',
      voltage: 66000,
    });
    expect(segmentTags({ ...base, utilityType: 'TELECOMMUNICATIONS', assetKind: 'OVERHEAD_LINE' })).toMatchObject({
      communication: 'line',
      location: 'overhead',
    });
    const node = { id: 'n', externalId: null, status: 'ACTIVE', district: null, geometry: null, elevationM: null, sample: true };
    expect(nodeTags({ ...node, utilityType: 'WASTEWATER', nodeKind: 'MANHOLE' })).toMatchObject({ man_made: 'manhole', manhole: 'sewer' });
    expect(nodeTags({ ...node, utilityType: 'ELECTRICITY', nodeKind: 'POLE' })).toMatchObject({ power: 'pole' });
    expect(nodeTags({ ...node, utilityType: 'TELECOMMUNICATIONS', nodeKind: 'POLE' })).toMatchObject({ man_made: 'utility_pole', utility: 'telecom' });
  });
});

describe('exports: file names', () => {
  it('aleppo-map-<date>.<ext> in Aleppo local time', () => {
    const at = new Date('2026-12-19T22:30:00Z'); // 01:30 on the 20th in Damascus (UTC+3)
    expect(exportDate(at)).toBe('2026-12-20');
    expect(exportFileName('glb', at)).toBe('aleppo-map-2026-12-20.glb');
    expect(exportFileName('osm', at)).toBe('aleppo-map-2026-12-20.osm');
    expect(exportFileName('gltf', at)).toBe('aleppo-map-2026-12-20-gltf.zip');
    expect(exportFileName('obj', at)).toBe('aleppo-map-2026-12-20-obj.zip');
  });
});
