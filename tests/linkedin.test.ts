import { describe, expect, it } from 'vitest';
import { linkedinNote, LINKEDIN_NOTE_LIMIT } from '../src/services/composer.js';
import { parsePage } from '../src/services/crawler.js';
import {
  collectPeople,
  parseStoredPeople,
  linkedinSearchLinks,
  looksLikePersonName,
  nameFromProfileSlug,
  parseLinkedinUrl,
  pickCompanyPage,
  rolesIn,
  type LinkedinLink,
} from '../src/services/linkedin.js';
import { parseTemplate } from '../src/services/template.js';

describe('parseLinkedinUrl', () => {
  it.each([
    ['https://www.linkedin.com/company/acme-infotech/', 'company', 'https://www.linkedin.com/company/acme-infotech'],
    ['https://in.linkedin.com/company/Acme-Infotech/about?trk=x', 'company', 'https://www.linkedin.com/company/acme-infotech'],
    ['//linkedin.com/showcase/acme-cloud', 'company', 'https://www.linkedin.com/company/acme-cloud'],
    ['https://www.linkedin.com/in/rahul-sharma-1a2b3c4d/', 'person', 'https://www.linkedin.com/in/rahul-sharma-1a2b3c4d'],
    ['http://in.linkedin.com/in/priya.k/details/experience', 'person', 'https://www.linkedin.com/in/priya.k'],
  ])('%s', (href, kind, url) => {
    expect(parseLinkedinUrl(href, 'https://acme.in/')).toMatchObject({ kind, url });
  });

  it.each([
    'https://www.linkedin.com/sharing/share-offsite/?url=https://acme.in',
    'https://www.linkedin.com/shareArticle?mini=true&url=x',
    'https://www.linkedin.com/feed/update/urn:li:activity:123',
    'https://www.linkedin.com/school/iit-bombay/',
    'https://www.linkedin.com/company/linkedin',
    'https://www.linkedin.com/company/',
    'https://lnkd.in/abc123',
    'https://notlinkedin.com/in/rahul',
    'mailto:rahul@acme.in',
  ])('ignores %s', (href) => {
    expect(parseLinkedinUrl(href)).toBeNull();
  });
});

describe('nameFromProfileSlug', () => {
  it.each([
    ['rahul-sharma-1a2b3c4d', 'Rahul Sharma'],
    ['priya-k-mehta', null],
    ['amit-patil', 'Amit Patil'],
    ['sneha_deshpande_123', 'Sneha Deshpande'],
    ['rahulsharma', null],
    ['acme-infotech', null],
    ['hr-team', null],
    ['a-b', null],
  ])('%s -> %s', (slug, name) => {
    expect(nameFromProfileSlug(slug)).toBe(name);
  });
});

describe('names and roles', () => {
  it('recognises names and roles', () => {
    expect(looksLikePersonName('Rahul Sharma')).toBe(true);
    expect(looksLikePersonName('Dr. A. K. Mehta')).toBe(true);
    expect(looksLikePersonName('Our Team')).toBe(false);
    expect(looksLikePersonName('Acme Infotech', 'Acme Infotech Pvt Ltd')).toBe(false);
    expect(looksLikePersonName('Chief Technology Officer')).toBe(false);
    expect(looksLikePersonName('Follow us on LinkedIn today')).toBe(false);
    expect(rolesIn('Rahul Sharma Co-Founder & CTO')).toBe('Co-founder, CTO');
    expect(rolesIn('Head HR')).toBe('HR');
    expect(rolesIn('Senior Developer')).toBeNull();
  });
});

describe('parsePage LinkedIn links', () => {
  const html = `<html><head>
    <script type="application/ld+json">{"@type":"Organization","sameAs":["https:\\/\\/www.linkedin.com\\/company\\/acme-infotech","https://facebook.com/acme"]}</script>
  </head><body>
    <section class="team">
      <div class="member"><img src="r.jpg"><h4>Rahul Sharma</h4><p>Co-Founder &amp; CTO</p>
        <a href="https://www.linkedin.com/in/rahul-sharma-1a2b3c/"><i class="fa fa-linkedin"></i></a></div>
      <div class="member"><h4>Neha Joshi</h4><span>HR Manager</span>
        <a href="https://in.linkedin.com/in/neha-joshi"><svg></svg></a></div>
      <div class="member"><a href="https://www.linkedin.com/in/vikram-rao-9988">Vikram Rao</a> leads our Android team.</div>
    </section>
    <p>Founded by <a href="https://www.linkedin.com/in/sanjay-kulkarni">Sanjay Kulkarni</a>, our founder, in 2015, after years of building ERP software for manufacturers across Maharashtra and Gujarat, with a team that has grown to forty people.</p>
    <footer><a href="https://www.linkedin.com/sharing/share-offsite/?url=https://acme.in">Share</a>
      <a href="https://www.linkedin.com/company/acme-infotech/">LinkedIn</a>
      <a href="https://www.linkedin.com/company/webcraft-agency">Site by WebCraft</a></footer>
  </body></html>`;
  const page = parsePage(html, 'https://acme.in/team', 'Acme Infotech Pvt Ltd');

  it('finds company pages, people, their names and roles, and skips share buttons', () => {
    const people = page.linkedin.filter((l) => l.kind === 'person');
    expect(people).toEqual([
      expect.objectContaining({ url: 'https://www.linkedin.com/in/rahul-sharma-1a2b3c', name: 'Rahul Sharma', role: 'Co-founder, CTO' }),
      expect.objectContaining({ url: 'https://www.linkedin.com/in/neha-joshi', name: 'Neha Joshi', role: 'HR' }),
      expect.objectContaining({ url: 'https://www.linkedin.com/in/vikram-rao-9988', name: 'Vikram Rao', role: null }),
      expect.objectContaining({ url: 'https://www.linkedin.com/in/sanjay-kulkarni', name: 'Sanjay Kulkarni', role: 'Founder' }),
    ]);
    const companies = page.linkedin.filter((l) => l.kind === 'company').map((l) => l.url);
    expect(companies).toEqual([
      'https://www.linkedin.com/company/acme-infotech',
      'https://www.linkedin.com/company/webcraft-agency',
      'https://www.linkedin.com/company/acme-infotech',
    ]);
    // JSON-LD isn't page text.
    expect(page.text).not.toContain('sameAs');
  });

  it('picks the company\'s own page over the agency that built the site', () => {
    expect(pickCompanyPage(page.linkedin, 'Acme Infotech Pvt Ltd', 'acme.in')).toBe('https://www.linkedin.com/company/acme-infotech');
    const onlyOther: LinkedinLink[] = [{ kind: 'company', url: 'https://www.linkedin.com/company/zeta', slug: 'zeta' }];
    expect(pickCompanyPage(onlyOther, 'Acme', 'acme.in')).toBe('https://www.linkedin.com/company/zeta');
    expect(pickCompanyPage([], 'Acme', null)).toBeNull();
  });

  it('treats a "personal" profile named after the company as its page, not as a person', () => {
    const links: LinkedinLink[] = [
      { kind: 'person', url: 'https://www.linkedin.com/in/neoliteinfotech', slug: 'neoliteinfotech', name: null, role: null },
      { kind: 'person', url: 'https://www.linkedin.com/in/amit-patil', slug: 'amit-patil', name: 'Amit Patil', role: 'CEO' },
    ];
    expect(pickCompanyPage(links, 'Neolite Infotech India Private Limited', 'neoliteinfotech.com')).toBe('https://www.linkedin.com/in/neoliteinfotech');
    expect(collectPeople(links, 'Neolite Infotech India Private Limited', 'neoliteinfotech.com').map((p) => p.name)).toEqual(['Amit Patil']);
  });

  it('lists founders, tech leads and HR first, once each', () => {
    const people = collectPeople([...page.linkedin, ...page.linkedin]);
    expect(people.map((p) => p.name)).toEqual(['Rahul Sharma', 'Sanjay Kulkarni', 'Neha Joshi', 'Vikram Rao']);
  });
});

describe('linkedinSearchLinks', () => {
  it('searches people at the company by role, without legal suffixes', () => {
    const links = linkedinSearchLinks('Acme Infotech Pvt. Ltd.');
    const keywords = (url: string) => new URL(url).searchParams.get('keywords');
    expect(keywords(links.hiring)).toBe('"Acme Infotech" AND (HR OR recruiter OR "talent acquisition" OR hiring)');
    expect(keywords(links.leaders)).toContain('"Acme Infotech" AND (founder OR CEO OR CTO');
    expect(links.companies).toBe('https://www.linkedin.com/search/results/companies/?keywords=Acme%20Infotech');
  });
});

describe('linkedinNote', () => {
  const template = parseTemplate('linkedin', 'Hi {{firstName}}, noticed {{company}} works on {{topic}} projects.\nOpen to a backend intern?');
  const company = {
    name: 'Acme Infotech Pvt Ltd',
    domain: 'acme.in',
    description: null,
    matchedKeywords: ['Node.js', 'Django'],
    techStack: ['Node.js', 'Django'],
    homepageText: null,
  };

  it('fills the company, its tech and the person, on one line', () => {
    expect(linkedinNote(template, company, 'Rahul Sharma')).toBe(
      'Hi Rahul, noticed Acme Infotech works on Django and Node.js projects. Open to a backend intern?',
    );
    expect(linkedinNote(template, company)).toMatch(/^Hi there,/);
    expect(LINKEDIN_NOTE_LIMIT).toBe(300);
  });

  it('rejects a subject line', () => {
    expect(() => parseTemplate('linkedin', 'Subject: hi\n\nHello')).toThrow(/no subject/);
  });
});

describe('honorifics', () => {
  it('are dropped from stored and found names', () => {
    const links: LinkedinLink[] = [
      { kind: 'person', url: 'https://www.linkedin.com/in/tanveer', slug: 'tanveer', name: 'Mr. Tanveer Patel', role: 'Founder' },
    ];
    expect(collectPeople(links)[0]!.name).toBe('Tanveer Patel');
    expect(parseStoredPeople([{ url: 'https://www.linkedin.com/in/x', name: 'Dr. Asha Rao', role: null }])[0]!.name).toBe('Asha Rao');
  });
});
