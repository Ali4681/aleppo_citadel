import { footprintToRoadMeters, metersToDegrees, nearAnyRoad, type RoadShape, type Shape } from './geo.js';

// Around the citadel: 1 m ≈ 0.000009° of latitude, ≈ 0.0000112° of longitude at 36.2°N.
const LAT = 36.2, LON = 37.16;
const dLat = (meters: number) => metersToDegrees(meters);
const dLon = (meters: number) => metersToDegrees(meters) / Math.cos((LAT * Math.PI) / 180);
/** A 10 m × 10 m footprint with its south-west corner at (LON, LAT). */
const square: Shape = { type: 'Polygon', coordinates: [[[LON, LAT], [LON + dLon(10), LAT], [LON + dLon(10), LAT + dLat(10)], [LON, LAT + dLat(10)], [LON, LAT]]] };
/** A north–south road `meters` east of the footprint's east wall. */
const eastRoad = (meters: number): Shape => ({ type: 'LineString', coordinates: [[LON + dLon(10 + meters), LAT - dLat(50)], [LON + dLon(10 + meters), LAT + dLat(50)]] });
const withBounds = (geometry: Shape): RoadShape => {
  const points = (geometry.type === 'LineString' ? geometry.coordinates : (geometry.coordinates as number[][][]).flat()) as number[][];
  return { geometry, minLongitude: Math.min(...points.map((p) => p[0])), maxLongitude: Math.max(...points.map((p) => p[0])), minLatitude: Math.min(...points.map((p) => p[1])), maxLatitude: Math.max(...points.map((p) => p[1])) };
};
const squareBounds = { minLongitude: LON, minLatitude: LAT, maxLongitude: LON + dLon(10), maxLatitude: LAT + dLat(10) };

describe('footprint to road distance', () => {
  it('measures the gap between the wall and the road in metres', () => {
    expect(footprintToRoadMeters(square, eastRoad(12))).toBeCloseTo(12, 1);
    expect(footprintToRoadMeters(square, eastRoad(40))).toBeCloseTo(40, 1);
  });

  it('is 0 when the road crosses or runs inside the footprint', () => {
    expect(footprintToRoadMeters(square, eastRoad(-5))).toBe(0);
    const inside: Shape = { type: 'LineString', coordinates: [[LON + dLon(3), LAT + dLat(3)], [LON + dLon(6), LAT + dLat(6)]] };
    expect(footprintToRoadMeters(square, inside)).toBe(0);
  });

  it('handles multi-part shapes', () => {
    const multiRoad: Shape = { type: 'MultiLineString', coordinates: [(eastRoad(80).coordinates as number[][]), (eastRoad(9).coordinates as number[][])] };
    expect(footprintToRoadMeters(square, multiRoad)).toBeCloseTo(9, 1);
    const multiFootprint: Shape = { type: 'MultiPolygon', coordinates: [square.coordinates as number[][][]] };
    expect(footprintToRoadMeters(multiFootprint, eastRoad(12))).toBeCloseTo(12, 1);
  });

  it('calls a building near a main road within 15 m, and not beyond', () => {
    expect(nearAnyRoad(square, squareBounds, [withBounds(eastRoad(14))], 15)).toBe(true);
    expect(nearAnyRoad(square, squareBounds, [withBounds(eastRoad(16))], 15)).toBe(false);
    expect(nearAnyRoad(square, squareBounds, [withBounds(eastRoad(500)), withBounds(eastRoad(3))], 15)).toBe(true);
    expect(nearAnyRoad(square, squareBounds, [], 15)).toBe(false);
  });
});
