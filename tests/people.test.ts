import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { parsePage } from '../src/services/crawler.js';
import { classifyEmail } from '../src/services/emailExtractor.js';
import { namedPeople } from '../src/services/enrichment.js';
import type { AcceptedAddress, AddressFinder } from '../src/services/mailboxCheck.js';
import {
  findPersonContacts,
  learnedShape,
  localParts,
  mergePeople,
  nameParts,
  parseStoredCompanyPeople,
  peopleInCards,
  peopleInJsonLd,
  personFor,
  shapeOf,
  type Person,
} from '../src/services/people.js';
import { foundersOnPage, ycPageFor } from '../src/sources/yc.js';

const person = (name: string, role: string | null = null, source: Person['source'] = 'site', url: string | null = null): Person => ({ name, role, source, url });
const brief = (people: readonly Person[]) => people.map((p) => [p.name, p.role]);

describe('names', () => {
  it('splits first and last names, and wants a real first name', () => {
    expect(nameParts('Rahul Sharma')).toEqual({ first: 'rahul', last: 'sharma' });
    expect(nameParts('Dr. Rahul K. Sharma')).toEqual({ first: 'rahul', last: 'sharma' });
    expect(nameParts('Rahul')).toEqual({ first: 'rahul', last: null });
    expect(nameParts('José Núñez')).toEqual({ first: 'jose', last: 'nunez' });
    expect(nameParts('A. K. Mehta')).toBeNull();
  });

  it("tries the most common shapes first, or the company's known one", () => {
    expect(localParts('Rahul Sharma')).toEqual(['rahul', 'rahul.sharma', 'rahulsharma', 'rsharma', 'rahuls']);
    expect(localParts('Rahul')).toEqual(['rahul']);
    expect(localParts('Rahul Sharma', 'first.last')[0]).toBe('rahul.sharma');
  });

  it('recognises the shape of an address and whose it is', () => {
    expect(shapeOf('nidhisingh', 'Nidhi Singh')).toBe('firstlast');
    expect(shapeOf('nsingh', 'Nidhi Singh')).toBe('flast');
    expect(shapeOf('info', 'Nidhi Singh')).toBeNull();
    const known = [
      { email: 'amit.rao@acme.com', name: 'Amit Rao' },
      { email: 'info@acme.com', name: null },
      { email: 'priya.nair@acme.com', name: 'Priya Nair' },
    ];
    expect(learnedShape(known)).toBe('first.last');
    expect(learnedShape([{ email: 'info@acme.com', name: null }])).toBeNull();
    const people = [person('Nidhi Singh', 'Co-founder'), person('Amit Rao')];
    expect(personFor('nidhisingh', people)).toBe(people[0]);
    expect(personFor('support', people)).toBeNull();
  });
});

describe('people on pages', () => {
  it('reads team cards with a role, and nothing else', () => {
    const $ = cheerio.load(`<div class="team">
      <div class="card"><h3>Rahul Sharma</h3><p>Co-founder &amp; CTO</p></div>
      <div class="card"><h3>Priya Nair</h3><p>Head of Engineering</p></div>
      <div class="card"><h3>Our Story</h3><p>We build software.</p></div>
      <div class="card"><h4>Amit Rao</h4><p>Loves cricket.</p></div>
    </div>`);
    expect(brief(peopleInCards($))).toEqual([
      ['Rahul Sharma', 'Co-founder, CTO'],
      ['Priya Nair', 'Head of Engineering'],
    ]);
  });

  it("doesn't give one card's role to its neighbour", () => {
    const $ = cheerio.load('<div><div><h3>Rahul Sharma</h3></div><div><h3>Priya Nair</h3><p>CEO</p></div></div>');
    expect(brief(peopleInCards($))).toEqual([['Priya Nair', 'CEO']]);
  });

  it('reads structured data', () => {
    const data = {
      '@type': 'Organization',
      name: 'Acme',
      founder: { '@type': 'Person', name: 'Rahul Sharma' },
      employee: [{ '@type': 'Person', name: 'Priya Nair', jobTitle: 'Chief Technology Officer' }],
    };
    const people = peopleInJsonLd([JSON.stringify(data), 'not json']);
    expect(brief(people)).toEqual([['Rahul Sharma', 'Founder'], ['Priya Nair', 'CTO']]);
    expect(people.every((p) => p.source === 'data')).toBe(true);
  });

  it('comes with every parsed page', () => {
    const html = `<html><body><div class="member"><h3>Rahul Sharma</h3><span>Founder</span></div>
      <script type="application/ld+json">{"founder": "Priya Nair"}</script></body></html>`;
    expect(parsePage(html, 'https://acme.in/team').people.map((p) => p.name)).toEqual(['Priya Nair', 'Rahul Sharma']);
  });

  it('merges mentions, founders first, filling in roles and links', () => {
    const url = 'https://www.linkedin.com/in/priya';
    const merged = mergePeople([person('Priya Nair', null, 'linkedin', url)], [person('Priya Nair', 'HR'), person('Rahul Sharma', 'Founder', 'yc')]);
    expect(merged.map((p) => [p.name, p.role, p.url])).toEqual([['Rahul Sharma', 'Founder', null], ['Priya Nair', 'HR', url]]);
  });

  it('stores people and ignores malformed ones', () => {
    const people = [person('Rahul Sharma', 'Founder', 'yc')];
    expect(parseStoredCompanyPeople(JSON.parse(JSON.stringify(people)))).toEqual(people);
    expect(parseStoredCompanyPeople([{ name: '' }, 'x', null, { role: 'CEO' }])).toEqual([]);
  });
});

describe('YC founders', () => {
  it('reads the active founders of a company page', () => {
    const founders = [
      { full_name: 'Asha  Rao', title: 'Founder/CEO', is_active: true },
      { full_name: 'Left Already', title: 'Co-founder', is_active: false },
      { full_name: 'Dev Shah', title: null },
    ];
    const data = JSON.stringify({ props: { company: { founders } } }).replaceAll('"', '&quot;');
    expect(brief(foundersOnPage(`<div data-page="${data}"></div>`))).toEqual([['Asha Rao', 'Founder, CEO'], ['Dev Shah', 'Founder']]);
    expect(foundersOnPage('<html></html>')).toEqual([]);
  });

  it('finds the page of the company on a domain', () => {
    const url = 'https://www.ycombinator.com/companies/acme';
    const companies = [{ name: 'Acme', website: 'https://www.acme.ai/', url }];
    expect(ycPageFor(companies, 'acme.ai')).toBe(url);
    expect(ycPageFor(companies, 'other.ai')).toBeNull();
  });
});

/** A mail server that knows these mailboxes (or accepts everything). */
function fakeChecker(mailboxes: string[], catchAll = false): AddressFinder & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async firstAccepted(_domain, groups) {
      return groups.map((group): AcceptedAddress | null => {
        if (catchAll) return { email: group[0]!, check: { status: 'catch_all', detail: '' } };
        const hit = group.find((email) => asked.push(email) && mailboxes.includes(email));
        return hit ? { email: hit, check: { status: 'valid', detail: '' } } : null;
      });
    },
  };
}

describe("finding people's addresses", () => {
  const people = [person('Rahul Sharma', 'Co-founder, CTO'), person('Priya Nair', 'HR'), person('Amit Rao')];

  it('keeps only confirmed addresses, of the two most relevant people', async () => {
    const checker = fakeChecker(['rahul@acme.in']);
    const found = await findPersonContacts(people, 'acme.in', [{ email: 'info@acme.in', name: null }], checker);
    expect(found.map((f) => [f.email, f.person.name, f.check.status])).toEqual([['rahul@acme.in', 'Rahul Sharma', 'valid']]);
    expect(checker.asked[0]).toBe('rahul@acme.in');
    expect(checker.asked.some((email) => email.includes('amit'))).toBe(false);
  });

  it('tries the known shape first, and skips people whose address is known', async () => {
    const checker = fakeChecker(['rahul.sharma@acme.in']);
    await findPersonContacts(people, 'acme.in', [{ email: 'neha.jain@acme.in', name: 'Neha Jain' }], checker);
    expect(checker.asked[0]).toBe('rahul.sharma@acme.in');
    const none = fakeChecker([]);
    await findPersonContacts(people.slice(0, 1), 'acme.in', [{ email: 'rsharma@acme.in', name: null }], none);
    expect(none.asked).toEqual([]);
  });

  it('guesses nothing on a domain that accepts any address', async () => {
    // Google Workspace says "OK" to any address on many domains, then bounces the email.
    expect(await findPersonContacts([person('Rahul Sharma', 'Founder')], 'acme.in', [], fakeChecker([], true))).toEqual([]);
  });
});

describe('contacts of a site', () => {
  const classified = (email: string, company = '') => classifyEmail({ email, source: 'SCRAPED_SITE' }, company);

  it("doesn't take shared inboxes for people", () => {
    for (const email of ['comms@mitigata.com', 'gov@spectrocloud.com', 'odr@genvest.ai', 'bewithus@ammras.com', 'kosh@koshex.com', 'acme@acme.in']) {
      expect(classified(email).confidence, email).toBe('LOW');
    }
    expect(classified('sahil@retape.ai').confidence).toBe('HIGH');
    // A person the mail server confirmed stays one, even with the company's name.
    const asha = classifyEmail({ email: 'asha@asha.ai', source: 'NAME_PATTERN', name: 'Asha Rao', role: 'Founder' });
    expect([asha.confidence, asha.kind, asha.name]).toEqual(['HIGH', 'person', 'Asha Rao']);
  });

  it('uses the name the site gives, and drops long run-together ones nobody vouches for', () => {
    const [nidhi] = namedPeople([classified('nidhisingh@acme.in')], [person('Nidhi Singh', 'Co-founder')]);
    expect([nidhi!.name, nidhi!.role, nidhi!.confidence]).toEqual(['Nidhi Singh', 'Co-founder', 'HIGH']);
    const others = namedPeople([classified('dpuneeshkumar@acme.in'), classified('rohit@acme.in')], []);
    expect(others.map((e) => e.name)).toEqual([null, 'Rohit']);
    expect(others[0]!.confidence).toBe('HIGH'); // still a person's mailbox: greeted "Hi there,"
  });
});
