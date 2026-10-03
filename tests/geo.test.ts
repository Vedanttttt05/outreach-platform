import { describe, expect, it } from 'vitest';
import { distanceToBoundaryKm, parseBoundary, pointInBoundary, searchArea, type Boundary } from '../src/utils/geo.js';

// A 10x10 square with a 2x2 hole in the middle ([lng, lat] like GeoJSON).
const square: Boundary = {
  type: 'Polygon',
  coordinates: [
    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
    [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
  ],
};

describe('parseBoundary', () => {
  it('accepts Polygon and MultiPolygon GeoJSON', () => {
    expect(parseBoundary(square)).toEqual(square);
    const multi = { type: 'MultiPolygon', coordinates: [square.coordinates] };
    expect(parseBoundary(multi)).toEqual(multi);
  });

  it.each([
    null,
    'Polygon',
    { type: 'Point', coordinates: [73, 19] },
    { type: 'Polygon', coordinates: [] },
    { type: 'Polygon', coordinates: [[[0, 0], [1, 1]]] }, // ring too short
    { type: 'Polygon', coordinates: [[['a', 0], [1, 0], [1, 1], ['a', 0]]] },
  ])('rejects %o', (value) => {
    expect(parseBoundary(value)).toBeNull();
  });
});

describe('pointInBoundary', () => {
  it('handles the outline and holes', () => {
    expect(pointInBoundary(2, 2, square)).toBe(true);
    expect(pointInBoundary(5, 5, square)).toBe(false); // in the hole
    expect(pointInBoundary(11, 5, square)).toBe(false);
  });

  it('checks every polygon of a MultiPolygon', () => {
    const islands: Boundary = {
      type: 'MultiPolygon',
      coordinates: [
        [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
        [[[5, 5], [6, 5], [6, 6], [5, 6], [5, 5]]],
      ],
    };
    expect(pointInBoundary(5.5, 5.5, islands)).toBe(true);
    expect(pointInBoundary(3, 3, islands)).toBe(false);
  });
});

describe('distanceToBoundaryKm', () => {
  // 0.1° x 0.1° square near the equator: one degree is ~111 km.
  const small: Boundary = { type: 'Polygon', coordinates: [[[0, 0], [0.1, 0], [0.1, 0.1], [0, 0.1], [0, 0]]] };

  it('measures to the nearest edge or corner', () => {
    expect(distanceToBoundaryKm(0.05, 0.13, small)).toBeCloseTo(3.34, 1); // 0.03° east of the east edge
    expect(distanceToBoundaryKm(-0.03, -0.04, small)).toBeCloseTo(5.57, 1); // diagonal from the corner
  });
});

describe('searchArea', () => {
  it('widens a narrow city box to the search radius around the center', () => {
    // Navi Mumbai: the OSM box is ~8 km wide.
    const area = searchArea({
      lat: 19.0308,
      lng: 73.0199,
      radiusKm: 15,
      bboxSouth: 18.9984,
      bboxWest: 72.9779,
      bboxNorth: 19.1895,
      bboxEast: 73.0497,
    });
    expect(area.west).toBeCloseTo(72.8772, 3);
    expect(area.east).toBeCloseTo(73.1626, 3);
    expect(area.south).toBeCloseTo(18.8961, 3);
    expect(area.north).toBeCloseTo(19.1895, 4); // the box already reaches further north
  });
});
