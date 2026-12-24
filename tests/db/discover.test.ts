import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/db/client.js';
import { discover, type DiscoverOptions } from '../../src/jobs/discover.js';
import { profileSchema, setActiveProfile } from '../../src/services/activeProfile.js';
import { searchMaps, setSearchMaps } from '../../src/services/appSettings.js';
import type { CompanyInput, Source } from '../../src/sources/index.js';
import type { Home } from '../../src/utils/jobPlace.js';
import { STUDENT } from '../profile.setup.js';
import { city, company, emptyDatabase } from './factories.js';

// Searching with made-up sources: which ones run, where their companies are saved and what turning maps off leaves alone.

const searched: string[] = [];
let outside: CompanyInput[] = [];
const source = (name: string, companySource: CompanyInput['source'], hasOutside = false): Source => ({
  name,
  isEnabled: () => true,
  discover: async (at) => {
    searched.push(`${name} ${at.name}`);
    return [{ name: `${name} ${at.name}`, source: companySource, website: `https://${name}-${at.name}.example`, locality: at.name }];
  },
  ...(hasOutside && {
    discoverOutside: async (home: Home) => {
      searched.push(`${name} outside, ${home.country}`);
      return outside;
    },
  }),
});

vi.mock('../../src/sources/index.js', async (original) => ({
  ...(await original<typeof import('../../src/sources/index.js')>()),
  createSources: () => [source('overture', 'OVERTURE'), source('yc', 'YC', true), source('hn', 'HN')],
}));

const run = async (options: DiscoverOptions = {}) => {
  searched.length = 0;
  const results = await discover(options);
  expect(results.filter((result) => result.status !== 'ok')).toEqual([]);
  return [...searched];
};
/** By name. Sorted here: databases differ in whether "hn" comes before "Nova". */
const saved = async () =>
  (await prisma.company.findMany({ include: { city: true } }))
    .map((c) => [c.name, c.city?.name ?? null, c.locality] as const)
    .sort(([a], [b]) => a.localeCompare(b, 'en'));

beforeEach(async () => {
  await emptyDatabase();
  setActiveProfile(STUDENT);
  outside = [];
  await city('Pune', 18);
});

describe('map sources', () => {
  it('are off for software until you switch them on, and keep what they found', async () => {
    await company('Found By Maps', { source: 'OVERTURE' });
    expect(await searchMaps()).toBe(false);
    expect(await run()).toEqual(['yc Pune', 'hn Pune', 'yc outside, India']);
    expect(await prisma.company.count({ where: { source: 'OVERTURE' } })).toBe(1);

    expect(await run({ city: 'Pune', maps: true })).toEqual(['yc Pune', 'hn Pune', 'overture Pune']);
    await setSearchMaps(true);
    expect(await run()).toEqual(['yc Pune', 'hn Pune', 'overture Pune', 'yc outside, India']);
    await setSearchMaps(false);
    expect(await run({ maps: false })).not.toContain('overture Pune');
    expect(await prisma.company.count({ where: { source: 'OVERTURE' } })).toBe(2);
  });

  it('are always searched in other fields, whatever the switch says', async () => {
    await setSearchMaps(false);
    setActiveProfile(profileSchema.parse({ field: 'custom', role: 'legal', fieldName: 'law', companyWords: ['law firm'] }));
    expect(await searchMaps()).toBe(true);
    expect(await run()).toContain('overture Pune');
  });
});

describe('companies outside your cities', () => {
  const remote = (name: string, extra: Partial<CompanyInput> = {}): CompanyInput => ({
    name, source: 'YC', website: `https://${name.toLowerCase()}.example`, locality: 'Remote (India)', productCompany: true, hiring: true, ...extra,
  });

  it('are saved without a city, once, with their openings', async () => {
    const opening = { title: 'Backend Intern', url: 'https://nova.example/jobs/1', location: 'India', source: 'yc' as const };
    outside = [remote('Nova', { openings: [opening] }), remote('Orbit', { locality: 'Jaipur' })];
    await run();
    await run();
    expect(await saved()).toEqual([
      ['hn Pune', 'Pune', 'Pune'],
      ['Nova', null, 'Remote (India)'],
      ['Orbit', null, 'Jaipur'],
      ['yc Pune', 'Pune', 'Pune'],
    ]);
    expect((await prisma.company.findFirstOrThrow({ where: { name: 'Nova' } })).openings).toEqual([opening]);
    expect((await prisma.company.findFirstOrThrow({ where: { name: 'Orbit' } })).openings).toBeNull();
  });

  it('add to a company you already have, and move to its city once you save that', async () => {
    const jaipur = await city('Jaipur', 26);
    const known = await company('Known', { domain: 'known.example', cityId: jaipur.id, hiring: null });
    outside = [remote('Known Inc', { website: 'https://known.example' }), remote('Orbit', { locality: 'Kochi' })];
    await run();
    expect(await prisma.company.findUniqueOrThrow({ where: { id: known.id } })).toMatchObject({ cityId: jaipur.id, hiring: true, productCompany: true });
    const kochi = await city('Kochi', 9);
    await run({ city: 'Kochi' });
    expect(await prisma.company.findFirstOrThrow({ where: { name: 'Orbit' } })).toMatchObject({ cityId: kochi.id });
  });

  it('aren’t searched for when you search one city', async () => {
    expect(await run({ city: 'Pune' })).toEqual(['yc Pune', 'hn Pune']);
  });
});
