import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE, roleLine, roleWanted, templateFor, templateValues } from '../src/services/composer.js';
import {
  cleanRole,
  companyFromSiteName,
  isJobBoard,
  jobPostFromHtml,
  nameFromHandle,
  nameFromHomepage,
  parseJobLink,
  roleFromSlug,
} from '../src/services/picks.js';
import { compareContacts, type RankedLead } from '../src/services/priority.js';
import { regradeContact } from '../src/services/rescore.js';
import { scoreItem, scoreTotals, withPickItem } from '../src/services/scorer.js';

describe('parseJobLink', () => {
  const POST = '0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0';

  it('reads the company and role from Wellfound and YC links without fetching them', () => {
    expect(parseJobLink('https://wellfound.com/company/acme-labs/jobs/3112345-backend-engineer-node-js')).toEqual({
      url: 'https://wellfound.com/company/acme-labs/jobs/3112345-backend-engineer-node-js',
      board: 'wellfound',
      handle: 'acme-labs',
      post: '3112345',
      slug: 'backend-engineer-node-js',
    });
    expect(parseJobLink('wellfound.com/jobs/998-founding-engineer').slug).toBe('founding-engineer');
    expect(parseJobLink('https://angel.co/company/acme').handle).toBe('acme');
    expect(parseJobLink('https://www.ycombinator.com/companies/acme/jobs/AbC12-senior-backend-engineer')).toMatchObject({
      board: 'yc',
      handle: 'acme',
      post: 'AbC12',
      slug: 'senior-backend-engineer',
    });
  });

  it('reads the board handle and post id of Lever, Greenhouse, Ashby and Workable', () => {
    expect(parseJobLink(`https://jobs.lever.co/acme/${POST}`)).toMatchObject({ board: 'lever', handle: 'acme', post: POST, slug: null });
    expect(parseJobLink('https://boards.greenhouse.io/acme/jobs/4012345').post).toBe('4012345');
    expect(parseJobLink('https://job-boards.greenhouse.io/acme/jobs/4012345').handle).toBe('acme');
    expect(parseJobLink('https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345')).toMatchObject({
      board: 'greenhouse',
      handle: 'acme',
      post: '4012345',
    });
    expect(parseJobLink(`https://jobs.ashbyhq.com/acme/${POST}`).post).toBe(POST);
    expect(parseJobLink('https://apply.workable.com/acme/j/AB12CD34/').post).toBe('AB12CD34');
  });

  it('takes any other link as a post page to read', () => {
    expect(parseJobLink('https://acme.io/careers/backend')).toEqual({
      url: 'https://acme.io/careers/backend',
      board: 'other',
      handle: null,
      post: null,
      slug: null,
    });
    expect(parseJobLink('not a link').board).toBe('other');
  });
});

it('tells job boards from company websites', () => {
  for (const link of ['wellfound.com/company/acme', 'https://jobs.lever.co/acme', 'www.linkedin.com/jobs/view/1', 'cutshort.io/job/x']) {
    expect(isJobBoard(link), link).toBe(true);
  }
  for (const link of ['acme.io', 'https://www.acme.co.in/careers', 'careers.acme.com']) expect(isJobBoard(link), link).toBe(false);
});

it.each([
  ['backend-engineer-node-js', 'Backend Engineer (Node.js)'],
  ['software-engineer-typescript-react', 'Software Engineer (Typescript, React)'],
  ['backend-developer-payments', 'Backend Developer Payments'],
  ['senior-backend-engineer-remote-india', 'Senior Backend Engineer'],
  ['sde-ii-backend', 'SDE II Backend'],
  ['founding-engineer-full-time', 'Founding Engineer'],
  ['ios-developer', 'iOS Developer'],
  [null, null],
  ['remote', null],
])('turns the words of a URL back into a title: %s -> %s', (slug, role) => {
  expect(roleFromSlug(slug)).toBe(role);
});

it("strips a board's wording, the company and where the job is from a title", () => {
  expect(cleanRole('Job Application for Backend Engineer at Acme', 'Acme')).toBe('Backend Engineer');
  expect(cleanRole('Acme - Backend Engineer (Remote)', 'Acme Labs Pvt Ltd')).toBe('Backend Engineer');
  expect(cleanRole('Backend Engineer | Acme Careers', 'Acme')).toBe('Backend Engineer');
  expect(cleanRole('Software Engineer, Backend (Bengaluru, India)')).toBe('Software Engineer, Backend');
  expect(cleanRole('Backend Engineer @ Acme', 'Acme')).toBe('Backend Engineer');
  expect(cleanRole('  SDE-1   (Node.js) ')).toBe('SDE-1 (Node.js)');
  expect(cleanRole('')).toBeNull();
});

it("prefers a post's structured data and falls back to its title", () => {
  const structured = `<html><head><title>Careers</title><script type="application/ld+json">
    {"@context": "https://schema.org", "@graph": [{"@type": "JobPosting", "title": "Backend Engineer (Remote)",
     "hiringOrganization": {"@type": "Organization", "name": "Acme", "sameAs": "https://acme.io"}}]}
    </script></head><body></body></html>`;
  expect(jobPostFromHtml(structured)).toEqual({ role: 'Backend Engineer', company: 'Acme', website: 'https://acme.io' });
  expect(jobPostFromHtml('<html><head><meta property="og:site_name" content="Acme"><title>Platform Engineer - Acme</title></head></html>')).toEqual({
    role: 'Platform Engineer',
    company: 'Acme',
    website: null,
  });
  expect(jobPostFromHtml("<html><head><script type='application/ld+json'>{broken</script></head></html>").role).toBeNull();
});

it('drops the careers wording from a site name', () => {
  for (const name of ['Careers at Acme', 'Acme Careers', 'Acme - Jobs', 'Acme']) expect(companyFromSiteName(name)).toBe('Acme');
  expect(companyFromSiteName('  ')).toBeNull();
});

it('takes the company name from its site name, or the title part matching the domain', () => {
  expect(nameFromHomepage('<title>Home | Acme Labs</title>', 'acmelabs.io')).toBe('Acme Labs');
  expect(nameFromHomepage('<meta property="og:site_name" content="Acme"><title>Welcome</title>', 'acme.in')).toBe('Acme');
  expect(nameFromHomepage('<title>Payroll for startups</title>', 'acme.in')).toBeNull();
  expect(nameFromHomepage('<title>Redirecting to www.acme.co.in</title>', 'acme.com')).toBeNull();
  expect(nameFromHandle('acme-labs')).toBe('Acme Labs');
});

describe('withPickItem', () => {
  const breakdown = [scoreItem('backendTech'), scoreItem('cmsOnly'), scoreItem('aiNotSoftwareCompany'), scoreItem('largeEmployer')];

  it('puts your pick first and drops every penalty', () => {
    const picked = withPickItem(breakdown, true);
    expect(picked.map((item) => item.key)).toEqual(['addedByYou', 'backendTech']);
    expect(scoreTotals(picked).score).toBe(13);
    expect(withPickItem(picked, true)).toEqual(picked);
  });

  it('leaves other companies as they were, without a stale pick', () => {
    expect(withPickItem(breakdown, false)).toEqual(breakdown);
    expect(withPickItem([scoreItem('addedByYou'), ...breakdown], false)).toEqual(breakdown);
  });
});

describe('job emails', () => {
  it('use the job templates at companies asked for a job', () => {
    const steps = ['initial', 'followup1', 'followup2', 'linkedin'] as const;
    expect(steps.map((step) => templateFor(step, { pitch: 'job' }))).toEqual(['job-initial', 'job-followup1', 'job-followup2', 'linkedin']);
    expect(templateFor('initial', { pitch: null })).toBe('initial');
    expect(templateFor('initial', { pitch: 'internship' })).toBe('initial');
    expect(templateFor('followup1', null)).toBe('followup1');
  });

  it("name the opening, or the work you're after", () => {
    expect(roleLine({ openRole: 'Backend Engineer' })).toBe("I'd like to apply for the Backend Engineer role.");
    expect(roleLine({ openRole: '  ' })).toBe("I'd like to join your team as a backend engineer.");
    const values = templateValues({ lead: { name: 'Priya', personalizedLine: null }, company: { name: 'Acme Pvt Ltd', openRole: null } });
    expect(values.role).toBe(DEFAULT_ROLE);
    // The subject doesn't name an opening they never posted.
    expect(values.roleWanted).toBe('Backend engineering roles');
    expect(roleWanted({ openRole: 'SDE-1' })).toBe('SDE-1 role');
  });
});

it("makes the address you typed the company's first contact, and keeps its grade", () => {
  const company = { score: 12, hiring: true, productCompany: false, productName: null };
  const contacts: RankedLead[] = [
    { id: 1, companyId: 1, confidence: 'HIGH', emailSource: 'NAME_PATTERN', company },
    { id: 2, companyId: 1, confidence: 'HIGH', emailSource: 'MANUAL', company },
  ];
  expect(contacts.sort(compareContacts).map((c) => c.id)).toEqual([2, 1]);
  const typed = { email: 'hello@acme.io', name: null, role: null, emailSource: 'MANUAL', confidence: 'HIGH' } as const;
  expect(regradeContact(typed, 'Acme')).toEqual({ confidence: 'HIGH', name: null });
});
