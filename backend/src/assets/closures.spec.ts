import { cutGeometry, cutLines, lengthOf, overlap, rangeOf, splitAt } from './closures.js';
import { buildOsm } from '../exports/osm-writer.js';
import type { ExportData, ExportRoad } from '../exports/export-data.js';

// About 111 m, north to south along one meridian, in two segments of about 55.6 m.
const road = {
  type: 'LineString',
  coordinates: [
    [37.16, 36.199],
    [37.16, 36.1995],
    [37.16, 36.2],
  ],
};

describe('road closures along the line', () => {
  it('measures the road and cuts a part of it between two distances', () => {
    expect(lengthOf(road)).toBeCloseTo(111.2, 0);
    const [part] = cutLines(road, 30, 80);
    expect(part).toHaveLength(3); // crosses the middle vertex
    expect(lengthOf({ type: 'LineString', coordinates: part })).toBeCloseTo(50, 1);
    expect(cutGeometry(road, 0, 20).type).toBe('LineString');
  });

  it('clamps a range to the road, and the whole road is 0 to its length', () => {
    expect(rangeOf(111.19, true)).toEqual([0, 111.19]);
    expect(rangeOf(111.19, false, 80, 30)).toEqual([30, 80]);
    expect(rangeOf(111.19, false, -5, 500)).toEqual([0, 111.19]);
  });

  it('finds overlapping parts, but touching ends do not overlap', () => {
    expect(overlap([10, 50], [40, 60])).toBe(true);
    expect(overlap([10, 50], [50, 60])).toBe(false);
    expect(overlap([0, 100], [20, 30])).toBe(true);
  });

  it('splits the road at the closed ranges into open and closed pieces, in order', () => {
    const pieces = splitAt(road, [{ from: 30, to: 80, tag: 0 }]);
    expect(pieces.map((piece) => piece.closed)).toEqual([null, 0, null]);
    const total = pieces.reduce((sum, piece) => sum + lengthOf({ type: 'MultiLineString', coordinates: piece.lines }), 0);
    expect(total).toBeCloseTo(lengthOf(road), 3);
  });

  it('the OSM export splits the way and tags only the closed piece access=no with the reason', () => {
    const exported: ExportRoad = {
      id: '22222222-2222-4222-8222-222222222222',
      externalId: 'way/9',
      name: 'Khan street',
      nameAr: null,
      roadClass: 'RESIDENTIAL',
      surface: 'UNKNOWN',
      widthMeters: null,
      lanes: null,
      oneWay: false,
      status: 'ACTIVE',
      condition: 'UNKNOWN',
      district: null,
      deadEnd: 'NONE',
      deadEndNote: null,
      closures: [
        { id: 'c1', fromMeters: 30, toMeters: 80, reason: 'RUBBLE', note: 'After the collapse', closedSince: '2026-12-01', reopenExpected: '2027-01-15' },
      ],
      geometry: road,
      tags: {},
    };
    const data = { layers: ['roads'], skipped: [], buildings: [], roads: [exported], segments: [], nodes: [], towers: [], pendingApplied: false, fields: {} };
    const xml = [...buildOsm(data as unknown as ExportData).chunks({ generatedAt: 'now', description: 'd' })].join('');
    const ways = xml.split('<way ').slice(1);
    expect(ways).toHaveLength(3);
    const closed = ways.filter((way) => way.includes('k="access" v="no"'));
    expect(closed).toHaveLength(1);
    expect(closed[0]).toContain('k="aleppo:closure_reason" v="rubble"');
    expect(closed[0]).toContain('k="aleppo:reopen_expected" v="2027-01-15"');
    expect(closed[0]).toContain('Closed: rubble. After the collapse');
    // The first piece keeps the OSM way ID; every piece keeps the road's own tags.
    expect(ways[0]).toMatch(/^id="9"/);
    for (const way of ways) expect(way).toContain('k="highway"');
  });
});
