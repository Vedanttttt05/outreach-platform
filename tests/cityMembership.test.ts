import { describe, expect, it } from 'vitest';
import { createMembershipCheck, type MembershipCity } from '../src/services/cityMembership.js';

const square = (west: number, south: number, east: number, north: number) => ({
  type: 'Polygon',
  coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
});

// Simplified geometry. Navi Mumbai and Bengaluru have official limits in OSM; Mumbai and Pune
// only have a center point, so they rely on Nominatim's box around it.
const naviMumbai: MembershipCity = {
  id: 1,
  name: 'Navi Mumbai',
  lat: 19.03,
  lng: 73.02,
  radiusKm: 25,
  bboxSouth: 19.0,
  bboxWest: 72.98,
  bboxNorth: 19.19,
  bboxEast: 73.05,
  boundary: square(72.98, 19.0, 73.05, 19.19),
};
const mumbai: MembershipCity = {
  id: 2,
  name: 'Mumbai',
  lat: 19.05,
  lng: 72.85,
  radiusKm: 25,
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
  radiusKm: 25,
  bboxSouth: 18.36,
  bboxWest: 73.69,
  bboxNorth: 18.68,
  bboxEast: 74.01,
  boundary: null,
};
const bengaluru: MembershipCity = {
  id: 4,
  name: 'Bengaluru',
  lat: 12.97,
  lng: 77.59,
  radiusKm: 25,
  bboxSouth: 12.83,
  bboxWest: 77.46,
  bboxNorth: 13.14,
  bboxEast: 77.78,
  boundary: square(77.46, 12.87, 77.78, 13.14),
};
const all = [naviMumbai, mumbai, pune, bengaluru];

describe('Navi Mumbai (has official limits)', () => {
  const check = createMembershipCheck(naviMumbai, all);

  it('keeps places inside the limits whose listing names an unsaved neighbour (Airoli says "Thane")', () => {
    expect(check({ locality: 'Thane', lat: 19.15, lng: 72.99 })).toEqual({ keep: true, reason: 'inside boundary' });
    const withoutMumbai = createMembershipCheck(naviMumbai, [naviMumbai, pune, bengaluru]);
    expect(withoutMumbai({ locality: 'Mumbai', lat: 19.07, lng: 73.0 })).toEqual({ keep: true, reason: 'inside boundary' });
  });

  it('gives a place to another saved city its address names, whatever its pin says', () => {
    expect(check({ locality: 'Mumbai', lat: 19.07, lng: 73.0 })).toEqual({ keep: false, reason: 'in another city' });
  });

  it('keeps places outside the limits that say Navi Mumbai or a CIDCO node (Kharghar)', () => {
    expect(check({ locality: 'Navi Mumbai', lat: 19.03, lng: 73.07 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Kharghar', lat: 19.04, lng: 73.07 })).toEqual({ keep: true, reason: 'locality' });
  });

  it('leaves out Thane and Mumbai places found in the search window', () => {
    expect(check({ locality: 'Thane', lat: 19.2, lng: 72.97 })).toEqual({ keep: false, reason: 'other city' });
    expect(check({ locality: 'Mumbai', lat: 19.12, lng: 72.9 })).toEqual({ keep: false, reason: 'in another city' });
  });

  it('does not keep anonymous points outside the limits', () => {
    expect(check({ lat: 19.12, lng: 72.9 })).toEqual({ keep: false, reason: 'outside boundary' });
  });
});

describe('Bengaluru (has official limits)', () => {
  const check = createMembershipCheck(bengaluru, all);

  it('keeps neighbourhood listings just outside the limits (Electronic City)', () => {
    expect(check({ locality: 'Anekal Sub-District', lat: 12.845, lng: 77.66 })).toEqual({ keep: true, reason: 'near boundary' });
  });

  it('leaves out neighbourhood listings far from the limits', () => {
    expect(check({ locality: 'Somewhere Rural', lat: 12.6, lng: 77.66 })).toEqual({ keep: false, reason: 'outside boundary' });
  });

  it('does not mistake "Kalyan Nagar" for the city of Kalyan', () => {
    expect(check({ locality: 'Kalyan Nagar', lat: 13.02, lng: 77.64 })).toEqual({ keep: true, reason: 'inside boundary' });
    expect(check({ locality: 'Kalyan Nagar' })).toEqual({ keep: true, reason: 'no location' });
  });
});

describe('Mumbai (no official limits in OSM)', () => {
  const check = createMembershipCheck(mumbai, all);

  it('keeps places whose locality is Mumbai', () => {
    expect(check({ locality: 'Mumbai', lat: 19.12, lng: 72.9 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Mumbai (Bombay)' })).toEqual({ keep: true, reason: 'locality' });
  });

  it('trusts the address over the pin, and leaves Navi Mumbai addresses to Navi Mumbai', () => {
    expect(check({ locality: 'Mumbai', lat: 19.07, lng: 73.0 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Vashi, Navi Mumbai' })).toEqual({ keep: false, reason: 'in another city' });
    expect(check({ locality: 'Ulwe', lat: 18.97, lng: 73.01 })).toEqual({ keep: false, reason: 'in another city' });
    expect(check({ lat: 19.07, lng: 73.0 })).toEqual({ keep: false, reason: 'in another city' });
  });

  it('leaves out unsaved cities inside its box', () => {
    expect(check({ locality: 'Thane', lat: 19.2, lng: 72.97 })).toEqual({ keep: false, reason: 'other city' });
    expect(check({ locality: 'Kalyan', lat: 19.24, lng: 73.13 })).toEqual({ keep: false, reason: 'other city' });
  });

  it('falls back to the box for neighbourhoods and missing localities', () => {
    expect(check({ locality: 'Andheri East', lat: 19.11, lng: 72.87 })).toEqual({ keep: true, reason: 'inside box' });
    expect(check({ lat: 19.0, lng: 72.84 })).toEqual({ keep: true, reason: 'inside box' });
    expect(check({ lat: 19.5, lng: 72.84 })).toEqual({ keep: false, reason: 'outside box' });
  });

  it('keeps registry and GitHub data, which have no location fields', () => {
    expect(check({})).toEqual({ keep: true, reason: 'no location' });
  });
});

describe('Pune (no official limits in OSM)', () => {
  it('includes Pimpri-Chinchwad and Hinjawadi as part of its metro area', () => {
    const check = createMembershipCheck(pune, all);
    expect(check({ locality: 'Pimpri-Chinchwad', lat: 18.63, lng: 73.8 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Hinjawadi', lat: 18.59, lng: 73.74 })).toEqual({ keep: true, reason: 'locality' });
    expect(check({ locality: 'Mulshi', lat: 18.55, lng: 73.7 })).toEqual({ keep: true, reason: 'inside box' });
  });

  it('hands Pimpri-Chinchwad over once it is saved as its own city', () => {
    const pcmc: MembershipCity = { ...pune, id: 5, name: 'Pimpri-Chinchwad', boundary: square(73.72, 18.58, 73.9, 18.72) };
    const check = createMembershipCheck(pune, [...all, pcmc]);
    expect(check({ locality: 'Pimpri-Chinchwad', lat: 18.63, lng: 73.8 })).toEqual({ keep: false, reason: 'in another city' });
    expect(check({ locality: 'Pimpri-Chinchwad' })).toEqual({ keep: false, reason: 'in another city' });
  });
});

describe('Delhi and Noida (both saved, listing pins are often wrong)', () => {
  const delhi: MembershipCity = { ...mumbai, id: 6, name: 'Delhi', boundary: square(76.84, 28.4, 77.34, 28.88) };
  const noida: MembershipCity = { ...mumbai, id: 7, name: 'Noida', boundary: square(77.3, 28.4, 77.5, 28.63) };
  const cities = [delhi, noida];
  // Real case: "D-67, Sector 2, Noida 201301", pinned in South Delhi.
  const place = { locality: 'Noida', lat: 28.535, lng: 77.252 };

  it('files the company under the city its address names', () => {
    expect(createMembershipCheck(delhi, cities)(place)).toEqual({ keep: false, reason: 'in another city' });
    expect(createMembershipCheck(noida, cities)(place)).toEqual({ keep: true, reason: 'locality' });
  });
});
