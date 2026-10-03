import { describe, expect, it } from 'vitest';
import { createMembershipCheck, type MembershipCity } from '../src/services/cityMembership.js';

// Simplified geometry: Navi Mumbai's OSM limits as a rectangle; Mumbai and Pune have no
// boundary in OSM, only Nominatim's box around their center point.
const naviMumbai: MembershipCity = {
  id: 1,
  name: 'Navi Mumbai',
  lat: 19.03,
  lng: 73.02,
  radiusKm: 15,
  bboxSouth: 19.0,
  bboxWest: 72.98,
  bboxNorth: 19.19,
  bboxEast: 73.05,
  boundary: {
    type: 'Polygon',
    coordinates: [[[72.98, 19.0], [73.05, 19.0], [73.05, 19.19], [72.98, 19.19], [72.98, 19.0]]],
  },
};
const mumbai: MembershipCity = {
  id: 2,
  name: 'Mumbai',
  lat: 19.05,
  lng: 72.85,
  radiusKm: 15,
  bboxSouth: 18.89,
  bboxWest: 72.69,
  bboxNorth: 19.21,
  bboxEast: 73.015,
  boundary: null,
};
const pune: MembershipCity = {
  id: 3,
  name: 'Pune',
  lat: 18.52,
  lng: 73.85,
  radiusKm: 15,
  bboxSouth: 18.36,
  bboxWest: 73.69,
  bboxNorth: 18.68,
  bboxEast: 74.01,
  boundary: null,
};
const all = [naviMumbai, mumbai, pune];

describe('Navi Mumbai (has OSM city limits)', () => {
  const check = createMembershipCheck(naviMumbai, all);

  it('keeps places inside the limits even when the listing says Mumbai', () => {
    expect(check({ locality: 'Mumbai', lat: 19.07, lng: 73.0 })).toEqual({ keep: true, reason: 'inside boundary' });
  });

  it('keeps places just outside the limits that say Navi Mumbai (Kharghar)', () => {
    expect(check({ locality: 'Navi Mumbai', lat: 19.03, lng: 73.07 })).toEqual({ keep: true, reason: 'locality' });
  });

  it('leaves out Thane and Mumbai places found in the search window', () => {
    expect(check({ locality: 'Thane', lat: 19.2, lng: 72.97 })).toEqual({ keep: false, reason: 'outside boundary' });
    expect(check({ locality: 'Mumbai', lat: 19.12, lng: 72.9 })).toEqual({ keep: false, reason: 'outside boundary' });
  });
});

describe('Mumbai (no OSM city limits)', () => {
  const check = createMembershipCheck(mumbai, all);

  it('keeps places whose locality is Mumbai', () => {
    expect(check({ locality: 'Mumbai', lat: 19.12, lng: 72.9 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Mumbai (Bombay)' })).toEqual({ keep: true, reason: 'locality' });
  });

  it('leaves Navi Mumbai to Navi Mumbai, by limits or by name', () => {
    expect(check({ locality: 'Mumbai', lat: 19.07, lng: 73.0 })).toEqual({ keep: false, reason: 'in another city' });
    expect(check({ locality: 'Vashi, Navi Mumbai' })).toEqual({ keep: false, reason: 'other city' });
  });

  it('leaves out other known cities inside its box', () => {
    expect(check({ locality: 'Thane', lat: 19.2, lng: 72.97 })).toEqual({ keep: false, reason: 'other city' });
  });

  it('falls back to the box when there is no city-level locality', () => {
    expect(check({ lat: 19.0, lng: 72.84 })).toEqual({ keep: true, reason: 'inside box' });
    expect(check({ locality: 'Andheri East', lat: 19.11, lng: 72.87 })).toEqual({ keep: true, reason: 'inside box' });
    expect(check({ lat: 19.5, lng: 72.84 })).toEqual({ keep: false, reason: 'outside box' });
  });

  it('keeps registry and GitHub data, which have no location fields', () => {
    expect(check({})).toEqual({ keep: true, reason: 'no location' });
  });
});

describe('Pune (no OSM city limits)', () => {
  const check = createMembershipCheck(pune, all);

  it('keeps neighbourhood localities like Hinjawadi inside the box', () => {
    expect(check({ locality: 'Hinjawadi', lat: 18.59, lng: 73.74 })).toEqual({ keep: true, reason: 'inside box' });
  });

  it('treats Pimpri-Chinchwad as its own city', () => {
    expect(check({ locality: 'Pimpri-Chinchwad', lat: 18.63, lng: 73.8 })).toEqual({ keep: false, reason: 'other city' });
  });
});
