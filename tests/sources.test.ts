import { describe, expect, it } from 'vitest';
import { isRelevantFoursquarePlace, mapFoursquarePlace } from '../src/sources/foursquare.js';
import { mapGeoapifyFeature } from '../src/sources/geoapify.js';
import { looksLikeCommunityOrg, topLanguages } from '../src/sources/github.js';
import { buildOverpassQuery, mapOverpassElement, type OverpassElement } from '../src/sources/overpass.js';
import { tileArea } from '../src/utils/geo.js';
import { nextLinkFromHeader } from '../src/utils/http.js';

const node = (tags: Record<string, string>): OverpassElement => ({ type: 'node', id: 1, tags });

describe('overpass', () => {
  it('builds a bbox query for names, office tags and craft=software', () => {
    const query = buildOverpassQuery({ south: 18.36, west: 73.69, north: 18.68, east: 74.01 });
    expect(query).toContain('[out:json]');
    expect(query).toContain('nwr["name"~"infotech|info tech|');
    expect(query).toContain('",i](18.36,73.69,18.68,74.01);');
    expect(query).toContain('nwr["office"~"^(it|company|software|telecommunication)$"](18.36,73.69,18.68,74.01);');
    expect(query).toContain('nwr["craft"~"^(software)$"]');
    expect(query).toContain('out tags center;');
  });

  it('maps tags to a company', () => {
    const result = mapOverpassElement(
      node({
        name: 'Famic Technologies Pvt Ltd',
        landuse: 'commercial', // real companies are sometimes mapped as campus areas
        website: 'famictech.com',
        'contact:email': 'info@famictech.com',
        phone: '+91 20 1234 5678',
        'addr:housenumber': 'Office 301',
        'addr:street': 'Magarpatta City',
        'addr:city': 'Pune',
        'addr:postcode': '411013',
      }),
    );
    expect(result).toEqual({
      company: {
        name: 'Famic Technologies Pvt Ltd',
        source: 'OVERPASS',
        website: 'famictech.com',
        emails: ['info@famictech.com'],
        phone: '+91 20 1234 5678',
        address: 'Office 301, Magarpatta City, Pune, 411013',
        description: null,
        lat: null,
        lng: null,
        locality: 'Pune',
      },
    });
  });

  it('reads coordinates from nodes and from way/relation centers', () => {
    const fromNode = mapOverpassElement({ type: 'node', id: 1, lat: 18.5, lon: 73.8, tags: { name: 'Acme Infotech' } });
    const fromWay = mapOverpassElement({ type: 'way', id: 2, center: { lat: 18.6, lon: 73.9 }, tags: { name: 'Acme Infotech' } });
    expect('company' in fromNode && [fromNode.company.lat, fromNode.company.lng]).toEqual([18.5, 73.8]);
    expect('company' in fromWay && [fromWay.company.lat, fromWay.company.lng]).toEqual([18.6, 73.9]);
  });

  it('prefers the English name when the local name is in another script', () => {
    const result = mapOverpassElement(node({ name: 'एक्मे इन्फोटेक', 'name:en': 'Acme Infotech', office: 'it' }));
    expect('company' in result && result.company.name).toBe('Acme Infotech');
  });

  it.each([
    [{ name: 'Victory Infotech', shop: 'computer' }, 'shop=computer'],
    [{ name: 'Infotech Park Phase 1', highway: 'bus_stop' }, 'highway=bus_stop'],
    [{ name: 'Rajiv Gandhi Infotech Park', landuse: 'commercial' }, 'name looks like a place'],
    [{ name: 'Seed Infotech', amenity: 'college' }, 'amenity=college'],
    [{ office: 'company' }, 'no name'],
  ])('skips %o (%s)', (tags, reason) => {
    expect(mapOverpassElement(node(tags))).toEqual({ skipped: reason });
  });

  it('splits wide search windows into tiles', () => {
    // ~53 x 53 km (Delhi) -> 2 x 2 tiles of at most 35 km; a small city stays one query.
    const delhi = tileArea({ south: 28.4, west: 76.84, north: 28.88, east: 77.385 });
    expect(delhi).toHaveLength(4);
    expect(delhi[0]).toMatchObject({ south: 28.4, west: 76.84 });
    expect(delhi[3]).toMatchObject({ north: 28.88, east: 77.385 });
    expect(tileArea({ south: 19.0, west: 72.98, north: 19.19, east: 73.05 })).toHaveLength(1);
  });

  it('keeps a shop-tagged element that is also an office', () => {
    expect('company' in mapOverpassElement(node({ name: 'Acme Infotech', shop: 'computer', office: 'it' }))).toBe(true);
  });
});

describe('geoapify', () => {
  it('keeps keyword names and reads contact data from properties or raw OSM tags', () => {
    const company = mapGeoapifyFeature({
      properties: {
        name: 'Acme Web Solutions',
        formatted: 'Baner Road, Pune 411045',
        datasource: { raw: { website: 'https://acmeweb.in', phone: '+91 98765 43210', email: 'hr@acmeweb.in' } },
      },
    });
    expect(company).toMatchObject({
      name: 'Acme Web Solutions',
      source: 'GEOAPIFY',
      website: 'https://acmeweb.in',
      phone: '+91 98765 43210',
      emails: ['hr@acmeweb.in'],
      address: 'Baner Road, Pune 411045',
    });
  });

  it('drops places whose name does not match the keywords', () => {
    expect(mapGeoapifyFeature({ properties: { name: 'Sunrise Logistics' } })).toBeNull();
  });

  it('keeps IT and company offices whatever their name, like Overpass', () => {
    const feature = { properties: { name: 'LogiNext Solutions', categories: ['office', 'office.it'] } };
    expect(mapGeoapifyFeature(feature)?.name).toBe('LogiNext Solutions');
  });

  it('uses the English name when the main name is in another script', () => {
    const feature = {
      properties: {
        name: 'एक्मे इन्फोटेक',
        categories: ['office.company'],
        datasource: { raw: { 'name:en': 'Acme Infotech' } },
      },
    };
    expect(mapGeoapifyFeature(feature)?.name).toBe('Acme Infotech');
    expect(mapGeoapifyFeature({ properties: { name: 'लोमा आयटी पार्क', categories: ['office.it'] } })).toBeNull();
  });
});

describe('foursquare', () => {
  const place = (name: string, ...categories: string[]) => ({
    fsq_place_id: name,
    name,
    categories: categories.map((c) => ({ name: c })),
  });

  it('keeps relevant categories even without a keyword name', () => {
    expect(isRelevantFoursquarePlace(place('Wednesday Solutions', 'Software Company'))).toBe(true);
    expect(isRelevantFoursquarePlace(place('Kleverk Designs Pvt Ltd', 'IT Service'))).toBe(true);
    expect(isRelevantFoursquarePlace(place('Xeedesign', 'Website Designer'))).toBe(true);
  });

  it('drops repair counters and schools filed under IT Service', () => {
    expect(isRelevantFoursquarePlace(place('Bombay Computers Laptop & Macbook Repair', 'IT Service'))).toBe(false);
    expect(isRelevantFoursquarePlace(place('Maple Service Center', 'IT Service'))).toBe(false);
    expect(isRelevantFoursquarePlace(place('EuroSchool Airoli - ICSE School', 'IT Service'))).toBe(false);
  });

  it('keeps keyword names unless every category is retail', () => {
    expect(isRelevantFoursquarePlace(place('Acme Infotech', 'Office'))).toBe(true);
    expect(isRelevantFoursquarePlace(place('Shree Infotech', 'Electronics Store', 'Computer Repair Shop'))).toBe(false);
  });

  it('maps contact fields', () => {
    expect(
      mapFoursquarePlace({
        fsq_place_id: 'x',
        name: 'Acme Infotech',
        website: 'https://acme.in',
        tel: '020 1234 5678',
        email: 'info@acme.in',
        latitude: 18.507,
        longitude: 73.807,
        location: { formatted_address: 'Kothrud, Pune', locality: 'Pune' },
      }),
    ).toEqual({
      name: 'Acme Infotech',
      source: 'FOURSQUARE',
      website: 'https://acme.in',
      phone: '020 1234 5678',
      emails: ['info@acme.in'],
      address: 'Kothrud, Pune',
      lat: 18.507,
      lng: 73.807,
      locality: 'Pune',
    });
  });

  it('follows Link headers', () => {
    expect(nextLinkFromHeader('<https://api.example.com/search?cursor=abc>; rel="next"')).toBe(
      'https://api.example.com/search?cursor=abc',
    );
    expect(nextLinkFromHeader('<https://x>; rel="prev"')).toBeNull();
    expect(nextLinkFromHeader(null)).toBeNull();
  });
});

describe('github', () => {
  const org = (login: string, name: string | null = null, description: string | null = null) => ({
    login,
    name,
    description,
  });

  it.each([
    org('GDG-Pune'),
    org('GDSCmitaoe'),
    org('dscvitpune', 'DSC VIT Pune'),
    org('pccoeacm'),
    org('Mozilla-Campus-Club-Cummins'),
    org('codecell', 'CodeCell COEP', 'Coding club of College of Engineering Pune'),
    org('xyz', 'PICT IEEE Student Branch'),
    org('csiber-official', 'CSIBER', 'Official GitHub of CSIBER – Autonomous Institute | NAAC A Grade'),
  ])('flags community org %o', (o) => {
    expect(looksLikeCommunityOrg(o)).toBe(true);
  });

  it('flags orgs with academic email or website domains', () => {
    expect(looksLikeCommunityOrg({ ...org('labx', 'Lab X'), email: 'labx@siberindia.edu.in' })).toBe(true);
    expect(looksLikeCommunityOrg({ ...org('labx', 'Lab X'), blog: 'https://labx.ac.in/' })).toBe(true);
    expect(looksLikeCommunityOrg({ ...org('acme', 'Acme'), email: 'hello@education.com', blog: 'https://acme.edutech.io' })).toBe(
      false,
    );
  });

  it.each([
    org('joshsoftware', 'Josh Software Private Limited', 'Ruby on Rails and Go consultancy'),
    org('wednesday-solutions', 'Wednesday Solutions', 'We build software products with our community of engineers'),
    org('saeloun'),
    org('acme-labs', 'Acme Labs'),
    org('dscout', 'dscout'),
  ])('keeps company org %o', (o) => {
    expect(looksLikeCommunityOrg(o)).toBe(false);
  });

  it('ranks languages of non-fork repos', () => {
    const repos = [
      { language: 'TypeScript', fork: false },
      { language: 'TypeScript', fork: false },
      { language: 'Go', fork: false },
      { language: 'Python', fork: true },
      { language: null, fork: false },
    ];
    expect(topLanguages(repos)).toEqual(['TypeScript', 'Go']);
  });
});
