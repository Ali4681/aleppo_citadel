import { BadRequestException } from '@nestjs/common';
import { assertDeadEnds, connects, endsMarked, endsOf, CONNECT_METRES } from './road-ends.js';
import { buildOsm } from '../exports/osm-writer.js';
import type { ExportData, ExportRoad } from '../exports/export-data.js';

const line = (coordinates: number[][]) => ({ type: 'LineString', coordinates });
// About 111 m north-south at Aleppo's latitude.
const main = line([
  [37.16, 36.199],
  [37.16, 36.2],
]);
// Starts on the main road's middle, ends 11 m to the east.
const branch = line([
  [37.16, 36.1995],
  [37.16012, 36.1995],
]);

describe('road ends and dead ends', () => {
  it('finds the first and last point of a line or a multi-line', () => {
    expect(endsOf(main)).toEqual({ start: [37.16, 36.199], end: [37.16, 36.2] });
    expect(
      endsOf({
        type: 'MultiLineString',
        coordinates: [
          [
            [1, 1],
            [2, 2],
          ],
          [
            [3, 3],
            [4, 4],
          ],
        ],
      }),
    ).toEqual({ start: [1, 1], end: [4, 4] });
    expect(endsOf({ type: 'Point', coordinates: [1, 1] })).toBeNull();
    expect(endsMarked('BOTH')).toEqual(['start', 'end']);
    expect(endsMarked('NONE')).toEqual([]);
  });

  it('an end on another road connects; a free end does not', () => {
    const ends = endsOf(branch)!;
    expect(connects(ends.start, [main])).toBe(true);
    expect(connects(ends.end, [main])).toBe(false);
    // Just outside the tolerance.
    expect(connects([37.16 + (CONNECT_METRES + 1) / 90_000, 36.1995], [main])).toBe(false);
  });

  it('refuses a dead end on a connected end with DEAD_END_CONNECTED', () => {
    expect(() => assertDeadEnds('END', { start: true, end: false })).not.toThrow();
    let error: unknown;
    try {
      assertDeadEnds('BOTH', { start: true, end: false });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'DEAD_END_CONNECTED', ends: ['start'] });
  });

  it('writes noexit=yes (and the note) on the dead-end node of the OSM export, not on the way', () => {
    const road: ExportRoad = {
      id: '11111111-1111-4111-8111-111111111111',
      externalId: 'way/7',
      name: null,
      nameAr: null,
      roadClass: 'RESIDENTIAL',
      surface: 'UNKNOWN',
      widthMeters: null,
      lanes: null,
      oneWay: false,
      status: 'ACTIVE',
      condition: 'UNKNOWN',
      district: null,
      deadEnd: 'END',
      deadEndNote: 'Closed by a gate',
      closures: [],
      geometry: branch,
      tags: {},
    };
    const data = { layers: ['roads'], skipped: [], buildings: [], roads: [road], segments: [], nodes: [], towers: [], pendingApplied: false, fields: {} };
    const xml = [...buildOsm(data as unknown as ExportData).chunks({ generatedAt: 'now', description: 'd' })].join('');
    const nodes = xml.split('<node ').slice(1);
    const tagged = nodes.filter((node) => node.includes('k="noexit" v="yes"'));
    expect(tagged).toHaveLength(1);
    expect(tagged[0]).toMatch(/lon="37\.16012/);
    expect(tagged[0]).toContain('Closed by a gate');
    expect(xml.split('<way ')[1].split('</way>')[0]).not.toContain('noexit');
  });
});
