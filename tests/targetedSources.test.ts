import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import type { City } from '../src/db/client.js';
import { homeOf, selectSources } from '../src/jobs/discover.js';
import { profileSchema, setActiveProfile } from '../src/services/activeProfile.js';
import { STUDENT } from './profile.setup.js';

// Where software companies are looked for: startup sources first, map sources only when switched on, and
// companies outside your cities. (Other fields: otherFields.test.ts.)

const settings = env as { GEOAPIFY_API_KEY?: string; FOURSQUARE_API_KEY?: string; GITHUB_TOKEN?: string };
const withKeys = () => Object.assign(settings, { GEOAPIFY_API_KEY: 'key', FOURSQUARE_API_KEY: 'key', GITHUB_TOKEN: 'key' });
afterEach(() => {
  setActiveProfile(STUDENT);
  delete settings.GEOAPIFY_API_KEY;
  delete settings.FOURSQUARE_API_KEY;
  delete settings.GITHUB_TOKEN;
});

const names = (...args: Parameters<typeof selectSources>) => selectSources(...args).map((source) => source.name);

describe('sources for software', () => {
  it('searches the startup sources first', () => {
    withKeys();
    expect(names({ listFile: 'startups.csv' }, [], true)).toEqual(['yc', 'hn', 'wikidata', 'list', 'overpass', 'overture', 'geoapify', 'foursquare', 'github']);
  });

  it('leaves the map sources out when they’re off, unless you ask for one', () => {
    withKeys();
    expect(names({}, [], false)).toEqual(['yc', 'hn', 'wikidata', 'github']);
    expect(names({ source: 'overture' }, [], false)).toEqual(['overture']);
  });
});

describe('companies outside your cities', () => {
  const cities = (...countries: Array<string | null>) => countries.map((country, i) => ({ id: i, name: `City ${i}`, country }) as City);

  it('looks in your cities’ country', () => {
    expect(homeOf(cities('India', 'India', 'Nepal'))).toMatchObject({ country: 'India', cities: [{ name: 'City 0' }, { name: 'City 1' }, { name: 'City 2' }] });
    expect(homeOf(cities('Germany'))?.country).toBe('Germany');
  });

  it('doesn’t guess a country', () => {
    expect(homeOf(cities(null))).toBeNull();
  });

  it('is for software only', () => {
    setActiveProfile(profileSchema.parse({ field: 'marketing' }));
    expect(homeOf(cities('India'))).toBeNull();
  });
});
