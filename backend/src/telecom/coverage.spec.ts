import {
  DEFAULT_COVERAGE_SETTINGS,
  NO_SIGNAL,
  angleBetween,
  bestSectorGain,
  cost231Hata,
  levelOf,
  normaliseSettings,
  receivedSignal,
  sectorGain,
  umaPathLoss,
} from './coverage.math.js';
import {
  aggregate,
  cellAt,
  centroidOf,
  countBuildings,
  countDrops,
  heightRaster,
  levelAt,
  makeGrid,
  propagate,
  buildingHeight,
  type TowerInput,
} from './coverage.engine.js';

describe('coverage formulas', () => {
  it('COST-231 Hata matches the textbook value (1800 MHz, 30 m mast, 1.5 m phone, 1 km, Cm 0)', () => {
    expect(cost231Hata(1800, 30, 1.5, 1, 0)).toBeCloseTo(136.2, 1);
    // Cm adds directly; loss grows with distance.
    expect(cost231Hata(1800, 30, 1.5, 1, 3) - cost231Hata(1800, 30, 1.5, 1, 0)).toBeCloseTo(3, 6);
    expect(cost231Hata(1800, 30, 1.5, 2, 3)).toBeGreaterThan(cost231Hata(1800, 30, 1.5, 1, 3));
  });

  it('3GPP TR 38.901 UMa: LOS before the breakpoint, NLOS = max(LOS, NLOS)', () => {
    // 3.5 GHz, 25 m mast, 1.5 m phone, 100 m: d3D = 102.72 m, breakpoint ≈ 560 m.
    expect(umaPathLoss(3.5, 25, 1.5, 100, true)).toBeCloseTo(83.1, 1);
    expect(umaPathLoss(3.5, 25, 1.5, 100, false)).toBeCloseTo(103.0, 1);
    expect(umaPathLoss(3.5, 25, 1.5, 1000, false)).toBeGreaterThan(umaPathLoss(3.5, 25, 1.5, 1000, true));
  });

  it('sector pattern: 0 dB at boresight, −3 dB at half the beamwidth, at most the front-to-back ratio', () => {
    expect(sectorGain(120, 120, 65, 25)).toBe(-0);
    expect(sectorGain(120 + 32.5, 120, 65, 25)).toBeCloseTo(-3, 6);
    expect(sectorGain(300, 120, 65, 25)).toBe(-25);
    expect(angleBetween(350, 10)).toBe(20);
    expect(bestSectorGain(200, [], 25)).toBe(0); // omnidirectional
    expect(
      bestSectorGain(
        240,
        [
          { azimuthDeg: 0, beamwidthDeg: 65 },
          { azimuthDeg: 240, beamwidthDeg: 65 },
        ],
        25,
      ),
    ).toBe(-0);
  });

  it('levels follow the thresholds per technology (4G RSRP defaults −80 / −95 / −110)', () => {
    const t = DEFAULT_COVERAGE_SETTINGS.technologies['4G'].thresholds;
    expect([levelOf(-80, t), levelOf(-80.5, t), levelOf(-95, t), levelOf(-110, t), levelOf(-111, t)]).toEqual([3, 2, 2, 1, 0]);
    expect(DEFAULT_COVERAGE_SETTINGS.technologies['5G'].model).toBe('3gpp-uma');
    expect(DEFAULT_COVERAGE_SETTINGS.technologies['2G'].model).toBe('cost231-hata');
  });

  it('subtracts the reference-signal offset and the obstruction (capped)', () => {
    const settings = DEFAULT_COVERAGE_SETTINGS;
    const base = { technology: '4G' as const, eirpDbm: 60, bandMhz: 1800, antennaHeightM: 30, distanceM: 500, bearingDeg: 0, sectors: [], settings };
    const clear = receivedSignal({ ...base, obstructions: 0 });
    expect(clear).toBeCloseTo(60 - cost231Hata(1800, 30, 1.5, 0.5, 3) - 30.8, 6);
    expect(receivedSignal({ ...base, obstructions: 2 })).toBeCloseTo(clear - 8, 6);
    expect(receivedSignal({ ...base, obstructions: 50 })).toBeCloseTo(clear - 20, 6);
  });

  it('normalises stored settings: clamps, fills the defaults, ignores unknown keys', () => {
    const settings = normaliseSettings({ gridSizeM: 2, technologies: { '4G': { thresholds: { excellent: -70 } } }, extra: true });
    expect(settings.gridSizeM).toBe(10);
    expect(settings.technologies['4G'].thresholds).toEqual({ excellent: -70, good: -95, weak: -110 });
    expect(settings).not.toHaveProperty('extra');
  });

  it('building height follows the voxel rule: height, else levels × 3 m, else 6 m', () => {
    expect(buildingHeight({ heightMeters: '12.5', levels: 2, properties: {} })).toBe(12.5);
    expect(buildingHeight({ heightMeters: null, levels: 3, properties: {} })).toBe(9);
    expect(buildingHeight({ heightMeters: null, levels: null, properties: { 'building:levels': '4' } })).toBe(12);
    expect(buildingHeight({ heightMeters: null, levels: null, properties: {} })).toBe(6);
  });
});

describe('coverage grid', () => {
  const extent = { west: 37.15, south: 36.19, east: 37.16, north: 36.2 };
  const settings = { ...DEFAULT_COVERAGE_SETTINGS, gridSizeM: 20 };
  const grid = makeGrid(extent, 20);
  // Operators are ids (rows of telecom_operators); A and B are two of them, C a third one with no tower.
  const A = 'op-a',
    B = 'op-b',
    C = 'op-c',
    OPERATORS = [A, B, C];
  const tower = (id: string, operatorId: string, longitude: number, status = 'ACTIVE'): TowerInput => ({
    id,
    name: id,
    operatorId,
    status,
    longitude,
    latitude: 36.195,
    district: null,
    groundElevationM: null,
    antennaHeightM: 30,
    technologies: [{ technology: '4G', eirpDbm: 60, bandMhz: 1800 }],
    sectors: [],
  });
  const square = (lon: number, lat: number, half = 0.0002) => ({
    type: 'Polygon',
    coordinates: [
      [
        [lon - half, lat - half],
        [lon + half, lat - half],
        [lon + half, lat + half],
        [lon - half, lat + half],
        [lon - half, lat - half],
      ],
    ],
  });

  it('signal falls with distance; a tall building between the tower and the cell costs the obstruction penalty', () => {
    const empty = heightRaster(grid, []);
    const t = tower('t', A, 37.152);
    const open = propagate(grid, empty, t, settings).get('4G')!;
    const near = cellAt(grid, 37.153, 36.195),
      far = cellAt(grid, 37.158, 36.195);
    expect(open[near]).toBeGreaterThan(open[far]);
    // A 60 m block at 37.155 stands between the tower and the far cell, not the near one.
    const blocked = propagate(grid, heightRaster(grid, [{ geometry: square(37.155, 36.195), height: 60 }]), t, settings).get('4G')!;
    expect(blocked[near]).toBe(open[near]);
    expect(open[far] - blocked[far]).toBe(4);
  });

  it('best server per operator id; DOWN and switched-off towers do not count', () => {
    const empty = heightRaster(grid, []);
    const towers = [tower('m1', A, 37.151), tower('m2', A, 37.159), tower('s1', B, 37.155, 'DOWN')];
    const perTower = new Map(towers.filter((t) => t.status === 'ACTIVE').map((t) => [t.id, propagate(grid, empty, t, settings)]));
    const all = aggregate(grid, towers, perTower, OPERATORS);
    const east = cellAt(grid, 37.1585, 36.195);
    expect(all.get(`${A}:4G`)![east]).toBe(perTower.get('m2')!.get('4G')![east]);
    expect(all.get(`${B}:4G`)!.every((value) => value === NO_SIGNAL)).toBe(true);
    expect(all.get(`${C}:4G`)!.every((value) => value === NO_SIGNAL)).toBe(true);
    const without = aggregate(grid, towers, perTower, OPERATORS, new Set(['m2']));
    expect(without.get(`${A}:4G`)![east]).toBe(perTower.get('m1')!.get('4G')![east]);
    // ALL is the strongest operator, BEST the best technology; a cell nobody reaches has no coverage.
    expect(levelAt(all, settings, east, 'ALL', 'BEST', OPERATORS)).toBe(levelAt(all, settings, east, A, '4G', OPERATORS));
    expect(levelAt(all, settings, east, B, 'BEST', OPERATORS)).toBe(0);
    expect(levelAt(all, settings, -1, A, '4G', OPERATORS)).toBe(0);
    // An operator that is not counted (inactive: no rasters) has no coverage, and ALL leaves it out.
    expect(levelAt(all, settings, east, 'op-unknown', '4G', OPERATORS)).toBe(0);
    const onlyB = aggregate(grid, towers, perTower, [B]);
    expect(onlyB.has(`${A}:4G`)).toBe(false);
    expect(levelAt(onlyB, settings, east, 'ALL', 'BEST', [B])).toBe(0);

    // Buildings: counts per level and the drops when m2 is switched off.
    const centres = [
      [37.1585, 36.195],
      [37.1515, 36.195],
    ] as const;
    const buildings = {
      id: ['east', 'west'],
      index: new Map([
        ['east', 0],
        ['west', 1],
      ]),
      district: [null, null],
      cell: new Int32Array(centres.map(([lon, lat]) => cellAt(grid, lon, lat))),
    };
    const state = { rasters: all, settings, buildings, operators: OPERATORS };
    const counts = countBuildings(state, all, () => true);
    const total = (c: { excellent: number; good: number; weak: number; none: number }) => c.excellent + c.good + c.weak + c.none;
    expect(total(counts[A]['4G'])).toBe(2);
    expect(counts[B]['4G'].none).toBe(2);
    expect(Object.keys(counts).sort()).toEqual(['ALL', A, B, C].sort());
    const drops = countDrops(state, all, without, () => true);
    expect(drops[A]['4G'].dropped).toBeGreaterThanOrEqual(1);
    expect(drops[B]['4G'].dropped).toBe(0);
  });

  it('takes the centroid of the largest ring', () => {
    const [lon, lat] = centroidOf(square(37.155, 36.195))!;
    expect(lon).toBeCloseTo(37.155, 9);
    expect(lat).toBeCloseTo(36.195, 9);
  });
});
