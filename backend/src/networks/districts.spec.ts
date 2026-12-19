import { anchorOf, districtLocator, midpointOf } from './districts.js';

const square = (x: number, y: number, size: number) => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ],
  ],
});

describe('network districts', () => {
  const locate = districtLocator([
    { name: 'A', geometry: square(0, 0, 1) },
    { name: 'B', geometry: square(1, 0, 1) },
    { name: 'Inner', geometry: square(0.2, 0.2, 0.2) },
    {
      name: 'Holed',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [5, 5],
            [8, 5],
            [8, 8],
            [5, 8],
            [5, 5],
          ],
          [
            [6, 6],
            [7, 6],
            [7, 7],
            [6, 7],
            [6, 6],
          ],
        ],
      },
    },
    { name: 'No shape', geometry: null },
  ]);

  it('puts a point in the polygon that contains it, the smallest one where they overlap', () => {
    expect(locate([0.5, 0.5])).toBe('A');
    expect(locate([1.5, 0.5])).toBe('B');
    expect(locate([0.3, 0.3])).toBe('Inner');
    expect(locate([3, 3])).toBeNull();
    expect(locate(null)).toBeNull();
  });

  it('leaves out holes', () => {
    expect(locate([5.5, 5.5])).toBe('Holed');
    expect(locate([6.5, 6.5])).toBeNull();
  });

  it('places a segment by the midpoint of its length', () => {
    // 0.1 inside A, then 1.8 inside B: the midpoint (0.95 along) is still in A; a longer B part moves it to B.
    expect(
      locate(
        anchorOf({
          type: 'LineString',
          coordinates: [
            [0.9, 0.5],
            [1.0, 0.5],
            [1.0, 0.5],
          ],
        }),
      ),
    ).toBe('A');
    expect(
      locate(
        anchorOf({
          type: 'LineString',
          coordinates: [
            [0.9, 0.5],
            [1.9, 0.5],
          ],
        }),
      ),
    ).toBe('B');
    expect(
      midpointOf([
        [0, 0],
        [2, 0],
      ]),
    ).toEqual([1, 0]);
    expect(anchorOf({ type: 'Point', coordinates: [0.5, 0.5] })).toEqual([0.5, 0.5]);
  });
});
