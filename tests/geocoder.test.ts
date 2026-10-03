import { describe, expect, it } from 'vitest';
import { parseNominatimPlace, pickCityResult, type NominatimPlace } from '../src/services/geocoder.js';

const polygon = {
  type: 'Polygon',
  coordinates: [[[72.97, 19.18], [73.0, 19.18], [73.0, 19.25], [72.97, 19.25], [72.97, 19.18]]],
};

const place = (display_name: string, addresstype: string, geojson: unknown = { type: 'Point', coordinates: [73, 19] }): NominatimPlace => ({
  display_name,
  addresstype,
  geojson,
  lat: '19.2',
  lon: '72.98',
  boundingbox: ['19.18', '19.25', '72.97', '73.0'],
});

describe('pickCityResult', () => {
  it('skips a district ranked above the city (Thane)', () => {
    const results = [
      place('Thane, Maharashtra, India', 'state_district', polygon),
      place('Thane, Thane Subdistrict, Thane, Maharashtra, India', 'city', polygon),
    ];
    expect(pickCityResult(results)).toBe(results[1]);
  });

  it('prefers the same-named city that has a boundary', () => {
    const results = [
      place('Navi Mumbai, Thane, Maharashtra, India', 'city'),
      place('Navi Mumbai, Thane Subdistrict, Maharashtra, India', 'city', polygon),
    ];
    expect(pickCityResult(results)).toBe(results[1]);
  });

  it('keeps a point-only city rather than its much larger district (Pune)', () => {
    const results = [
      place('Pune, Pune City Subdistrict, Pune District, Maharashtra, India', 'city'),
      place('Pune District, Maharashtra, India', 'state_district', polygon),
    ];
    expect(pickCityResult(results)).toBe(results[0]);
  });

  it('falls back to the first result when nothing is city-level', () => {
    const results = [place('Hinjawadi, Pune, Maharashtra, India', 'suburb')];
    expect(pickCityResult(results)).toBe(results[0]);
    expect(pickCityResult([])).toBeUndefined();
  });
});

describe('parseNominatimPlace', () => {
  it('keeps polygon boundaries and ignores points', () => {
    expect(parseNominatimPlace(place('Thane', 'city', polygon)).boundary).toEqual(polygon);
    expect(parseNominatimPlace(place('Pune', 'city')).boundary).toBeNull();
  });
});
