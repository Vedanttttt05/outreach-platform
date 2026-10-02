import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { City } from '../src/db/client.js';
import { evaluateMcaRecord, mapMcaHeaders, McaSource, parseRegistrationDate } from '../src/sources/mca.js';
import { UserError } from '../src/utils/errors.js';

const iso = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

describe('parseRegistrationDate', () => {
  it.each([
    ['2019-05-14', '2019-05-14'],
    ['2019-05-14T00:00:00', '2019-05-14'],
    ['14-05-2019', '2019-05-14'],
    ['14/05/2019', '2019-05-14'],
    ['05/14/2019', '2019-05-14'], // month-first only when day-first is impossible
    ['03-04-2020', '2020-04-03'], // ambiguous: day-first (Indian convention)
    ['14-May-2019', '2019-05-14'],
    ['14-MAY-19', '2019-05-14'],
  ])('%s -> %s', (raw, expected) => {
    expect(iso(parseRegistrationDate(raw))).toBe(expected);
  });

  it.each(['31-02-2020', 'yesterday', '', undefined])('rejects %s', (raw) => {
    expect(parseRegistrationDate(raw)).toBeNull();
  });
});

describe('mapMcaHeaders', () => {
  it('understands both export styles', () => {
    expect(
      mapMcaHeaders(['CORPORATE_IDENTIFICATION_NUMBER', 'COMPANY_NAME', 'COMPANY_STATUS', 'DATE_OF_REGISTRATION', 'REGISTERED_OFFICE_ADDRESS']),
    ).toEqual([false, 'name', 'status', 'registeredOn', 'address']);
    expect(
      mapMcaHeaders(['CIN', 'CompanyName', 'CompanyStatus', 'CompanyRegistrationdate_date', 'Registered_Office_Address', 'nic_code']),
    ).toEqual([false, 'name', 'status', 'registeredOn', 'address', false]);
  });

  it('explains which columns are missing', () => {
    expect(() => mapMcaHeaders(['CIN', 'CompanyName'])).toThrow(UserError);
    expect(() => mapMcaHeaders(['CIN', 'CompanyName'])).toThrow(/no column for status, registeredOn, address/);
  });
});

describe('evaluateMcaRecord', () => {
  const cities = [
    { id: 1, name: 'Pune' },
    { id: 2, name: 'Navi Mumbai' },
  ];
  const after = new Date('2018-10-01');
  const row = {
    name: 'ACME INFOTECH PRIVATE LIMITED',
    status: 'Active',
    registeredOn: '14-05-2021',
    address: 'Office 5, Baner Road, PUNE Maharashtra 411045',
    activity: 'Computer and related activities',
  };

  it('keeps an active, recent, keyword-named company in a saved city', () => {
    expect(evaluateMcaRecord(row, cities, after)).toEqual({
      city: cities[0],
      company: {
        name: 'ACME INFOTECH PRIVATE LIMITED',
        source: 'MCA',
        address: row.address,
        description: 'Computer and related activities',
      },
    });
  });

  it.each([
    [{ status: 'Strike Off' }, 'inactive'],
    [{ name: 'ACME LOGISTICS PRIVATE LIMITED' }, 'name'],
    [{ registeredOn: 'unknown' }, 'date'],
    [{ registeredOn: '01-01-2010' }, 'too old'],
    [{ address: 'MG Road, Nashik' }, 'city'],
  ])('skips %o as %s', (override, reason) => {
    expect(evaluateMcaRecord({ ...row, ...override }, cities, after)).toEqual({ skipped: reason });
  });

  it('drops numeric NIC codes as descriptions', () => {
    const result = evaluateMcaRecord({ ...row, activity: '62011' }, cities, after);
    expect('company' in result && result.company.description).toBeNull();
  });
});

describe('McaSource', () => {
  const city = (id: number, name: string) => ({ id, name }) as City;
  const recent = `15-06-${new Date().getFullYear() - 1}`;

  it('parses a CSV once and buckets rows by city', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mca-'));
    const file = join(dir, 'master.csv');
    writeFileSync(
      file,
      '﻿COMPANY_NAME,COMPANY_STATUS,DATE_OF_REGISTRATION,REGISTERED_OFFICE_ADDRESS,PRINCIPAL_BUSINESS_ACTIVITY\n' +
        `ACME INFOTECH PRIVATE LIMITED,ACTV,${recent},"Office 5, Baner, PUNE 411045",Computer and related activities\n` +
        `ZEN WEB SOLUTIONS LLP,Active,${recent},"Sector 17, Vashi, Navi Mumbai 400703",\n` +
        `OLD SOFTECH PRIVATE LIMITED,Active,01-01-2001,"Kothrud, Pune",\n` +
        `RIVER LOGISTICS PRIVATE LIMITED,Active,${recent},"Pune",\n`,
    );
    const pune = city(1, 'Pune');
    const navi = city(2, 'Navi Mumbai');
    const source = new McaSource(file, [pune, navi]);

    expect((await source.discover(pune)).map((c) => c.name)).toEqual(['ACME INFOTECH PRIVATE LIMITED']);
    expect((await source.discover(navi)).map((c) => c.name)).toEqual(['ZEN WEB SOLUTIONS LLP']);
  });

  it('rejects files without the expected columns', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mca-'));
    const file = join(dir, 'wrong.csv');
    writeFileSync(file, 'name,email,company\nA,a@b.com,Acme\n');
    await expect(new McaSource(file, [city(1, 'Pune')]).discover(city(1, 'Pune'))).rejects.toThrow(/no column for/);
  });

  it('is disabled without a file', () => {
    expect(new McaSource(undefined, []).isEnabled()).toBe(false);
  });
});
