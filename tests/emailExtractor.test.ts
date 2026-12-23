import { describe, expect, it } from 'vitest';
import {
  classifyEmail,
  decodeCloudflareEmail,
  domainLabel,
  extractEmailsFromText,
  extractPhones,
  filterEmailCandidates,
  isSharedInbox,
  personNameFromLocal,
  rankEmails,
  type EmailCandidate,
} from '../src/services/emailExtractor.js';

const cfEncode = (email: string, key = 0x42) =>
  [key, ...[...email].map((ch) => ch.charCodeAt(0) ^ key)].map((n) => n.toString(16).padStart(2, '0')).join('');

describe('extraction', () => {
  it('finds plain and obfuscated emails, ignoring image names', () => {
    expect(extractEmailsFromText('Mail info@acme.in or hr [at] acme [dot] in. Logo: logo@2x.png')).toEqual([
      'info@acme.in',
      'hr@acme.in',
    ]);
  });

  it("decodes Cloudflare's email protection", () => {
    expect(decodeCloudflareEmail(cfEncode('careers@acme.co.in'))).toBe('careers@acme.co.in');
    expect(decodeCloudflareEmail('zz')).toBeNull();
  });

  it('finds Indian mobile and landline numbers, skipping toll-free and junk', () => {
    expect(extractPhones('Call +91 98765 43210, 022-2781 1234 or 1800-123-4567. GST 27AAACA1234Z1Z5, ID 0000000000')).toEqual([
      '+91 98765 43210',
      '022-2781 1234',
    ]);
  });
});

describe('filterEmailCandidates', () => {
  const site = (email: string, page: EmailCandidate['page'] = 'home'): EmailCandidate => ({ email, source: 'SCRAPED_SITE', page });

  it('keeps company addresses, including sister domains', () => {
    const kept = filterEmailCandidates([site('hr@acme.in'), site('sales@acme.co.in'), site('a@ACME.in')], 'acme.in');
    expect(kept.map((c) => c.email)).toEqual(['hr@acme.in', 'sales@acme.co.in', 'a@acme.in']);
  });

  it('drops no-reply, placeholders, trackers and other organisations', () => {
    const kept = filterEmailCandidates(
      [
        site('noreply@acme.in'),
        site('your@email.com'),
        site('name@company.com'),
        site('abc123@sentry.wixpress.com'),
        site('hello@webagency.com'),
      ],
      'acme.in',
    );
    expect(kept).toEqual([]);
  });

  it('accepts Gmail-type addresses only from the contact page or a listing', () => {
    const kept = filterEmailCandidates(
      [site('acme.founder@gmail.com', 'about'), site('rahul.acme@gmail.com', 'contact'), { email: 'acmeit@yahoo.in', source: 'LISTING' }],
      'acme.in',
    );
    expect(kept.map((c) => c.email)).toEqual(['rahul.acme@gmail.com', 'acmeit@yahoo.in']);
  });

  it('drops placeholder role mailboxes on free-mail providers', () => {
    const listing = (email: string): EmailCandidate => ({ email, source: 'LISTING' });
    const kept = filterEmailCandidates([listing('info@gmail.com'), listing('careers@gmail.com'), listing('ceo@yahoo.com'), listing('acme.it@gmail.com')], 'acme.in');
    expect(kept.map((c) => c.email)).toEqual(['acme.it@gmail.com']);
  });

  it('works out the organisation part of multi-part domains', () => {
    expect(domainLabel('mail.acme.co.in')).toBe('acme');
    expect(domainLabel('www.acme.com')).toBe('acme');
  });
});

describe('classifyEmail', () => {
  const classify = (email: string, extra: Partial<EmailCandidate> = {}) =>
    classifyEmail({ email, source: 'SCRAPED_SITE', ...extra }, 'Acme Infotech');

  it.each([
    ['rahul.sharma@acme.in', 'HIGH', 'person', 'Rahul Sharma'],
    ['priya@acme.in', 'HIGH', 'person', 'Priya'],
    // Common names that contain business-ish fragments ("it", "hub")
    ['amit@acme.in', 'HIGH', 'person', 'Amit'],
    ['rohit.patil@acme.in', 'HIGH', 'person', 'Rohit Patil'],
    ['shubham@acme.in', 'HIGH', 'person', 'Shubham'],
    ['acme.it@gmail.com', 'LOW', 'generic', null],
    ['abhijit@acme.in', 'HIGH', 'person', 'Abhijit'],
    ['rajendrait@gmail.com', 'LOW', 'generic', null],
    ['itsupport@acme.in', 'LOW', 'generic', null],
    ['itmanager@acme.in', 'LOW', 'generic', null],
    ['ict.acmesysit@gmail.com', 'LOW', 'generic', null],
    ['ceo@acme.in', 'HIGH', 'leader', null],
    ['hr@acme.in', 'MEDIUM', 'hiring', null],
    ['careers.india@acme.in', 'MEDIUM', 'hiring', null],
    ['info@acme.in', 'LOW', 'generic', null],
    ['acmeinfotech@gmail.com', 'LOW', 'generic', null],
    ['digital.solutions@gmail.com', 'LOW', 'generic', null],
    ['seo@acme.in', 'LOW', 'generic', null],
    ['experts@acme.in', 'LOW', 'generic', null],
    // Mailbox words that pass a naive "looks like a first name" check, seen on real sites
    ['grow@acme.in', 'LOW', 'generic', null],
    ['learning@acme.in', 'LOW', 'generic', null],
    ['trainings@acme.in', 'LOW', 'generic', null],
    ['sales.kr@acme.in', 'LOW', 'generic', null],
    ['support.india@acme.in', 'LOW', 'generic', null],
    ['salesva@acme.in', 'LOW', 'generic', null],
    ['infoin@acme.in', 'LOW', 'generic', null],
    ['hiren@acme.in', 'HIGH', 'person', 'Hiren'],
    ['pmo@acme.in', 'LOW', 'generic', null],
    // Read as people on real sites before: invitations, departments, branches, typos
    ['reachus@acme.in', 'LOW', 'generic', null],
    ['refunds@acme.in', 'LOW', 'generic', null],
    ['mumbai@acme.in', 'LOW', 'generic', null],
    ['partnership@acme.in', 'LOW', 'generic', null],
    ['uksales@acme.in', 'LOW', 'generic', null],
    ['businessusa@acme.in', 'LOW', 'generic', null],
    ['ukpeoplesupport@acme.in', 'MEDIUM', 'hiring', null], // a people (HR) team
    ['humanresources@acme.in', 'MEDIUM', 'hiring', null],
    ['hiringsupportindia@acme.in', 'MEDIUM', 'hiring', null],
    ['international@acme.in', 'LOW', 'generic', null],
    ['carrers@acme.in', 'MEDIUM', 'hiring', null],
    ['chairman@acme.in', 'HIGH', 'leader', null],
    ['pradeep@acme.in', 'HIGH', 'person', 'Pradeep'],
  ])('%s -> %s (%s)', (email, confidence, kind, name) => {
    const result = classify(email);
    expect([result.confidence, result.kind, result.name]).toEqual([confidence, kind, name]);
  });

  it('trusts names from GitHub/Hunter and marks guesses LOW', () => {
    expect(classify('dev@acme.in', { source: 'GITHUB_PROFILE', name: 'Asha Rao' })).toMatchObject({ confidence: 'HIGH', name: 'Asha Rao' });
    // A name printed next to a department mailbox on a page doesn't make it personal (the name is kept).
    expect(classify('reachus@acme.in', { name: 'Ravi Kumar' })).toMatchObject({ confidence: 'LOW', kind: 'generic', name: 'Ravi Kumar' });
    expect(classify('ravi@acme.in', { name: 'Ravi Kumar' })).toMatchObject({ confidence: 'HIGH', kind: 'person' });
    expect(classify('hr@acme.in', { source: 'PATTERN_GUESS' })).toMatchObject({ confidence: 'LOW', kind: 'guess' });
  });

  it('only reads plausible names', () => {
    expect(personNameFromLocal('r.sharma')).toBe('R Sharma');
    expect(personNameFromLocal('xkcd')).toBeNull(); // no vowel
    expect(personNameFromLocal('acme123')).toBeNull();
    expect(personNameFromLocal('rahul.sales')).toBeNull(); // department word in it
  });
});

describe('isSharedInbox', () => {
  it('tells a company’s mailboxes from a person’s, and doesn’t guess about the rest', () => {
    for (const email of ['info@acme.in', 'careers@acme.in', 'hr.india@acme.in', 'mumbai@acme.in', 'acme@acme.in', 'support-team@acme.in']) expect(isSharedInbox(email), email).toBe(true);
    for (const email of ['priya@acme.in', 'priya.patel@acme.in', 'ceo@acme.in', 'nk12@acme.in']) expect(isSharedInbox(email), email).toBe(false);
  });
});

describe('rankEmails', () => {
  it('orders named people, then leaders, HR, generic and guesses; own domain first', () => {
    const emails = [
      'hr@acme.in',
      'info@acme.in',
      'ceo@acme.in',
      'rahul@gmail.com',
      'priya@acme.in',
    ].map((email) => classifyEmail({ email, source: 'SCRAPED_SITE', page: 'contact' }, 'Acme'));
    const guess = classifyEmail({ email: 'careers@acme.in', source: 'PATTERN_GUESS' }, 'Acme');
    expect(rankEmails([...emails, guess], 'acme.in').map((e) => e.email)).toEqual([
      'priya@acme.in',
      'rahul@gmail.com',
      'ceo@acme.in',
      'hr@acme.in',
      'info@acme.in',
      'careers@acme.in',
    ]);
  });
});
