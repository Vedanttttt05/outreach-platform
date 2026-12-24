import { afterEach, describe, expect, it } from 'vitest';
import { FIELD_KEYS, FIELDS, fieldFor } from '../src/config/fields/index.js';
import { SOURCE_NAMES } from '../src/sources/index.js';
import { buildOverpassQuery } from '../src/sources/overpass.js';
import { evaluateOverturePlace, type OverturePlace } from '../src/sources/overture.js';
import { activeField, isNonCompanyName, matchesCompanyName, profileSchema, setActiveProfile, type Profile } from '../src/services/activeProfile.js';
import { firstNameFor, linkedinNote, LINKEDIN_NOTE_LIMIT, templateValues } from '../src/services/composer.js';
import { fitScoreItem, parseFitAnswer } from '../src/services/fitCheck.js';
import { linkedinSearchLinks, rolesIn } from '../src/services/linkedin.js';
import { checkNotCopied, cleanWork, fallbackLine, validateLine, validateWork } from '../src/services/personalizer.js';
import { scoreCompany } from '../src/services/scorer.js';
import { loadTemplate, renderTemplate, TEMPLATE_NAMES } from '../src/services/template.js';
import { STUDENT } from './profile.setup.js';

const custom = { name: 'architecture', siteWords: ['Residential design', 'Urban planning'], nameWords: ['architects', 'design associates'] };

const PEOPLE: Record<Exclude<Profile['field'], 'software'>, Profile> = {
  design: profileSchema.parse({ field: 'design', role: 'UX design', jobTitle: 'UX designer', intro: 'a final-year design student', links: { portfolio: 'https://asha.example' } }),
  marketing: profileSchema.parse({
    field: 'marketing', role: 'marketing', jobTitle: 'marketing executive', intro: 'a final-year BBA student', links: { linkedin: 'https://linkedin.com/in/asha' },
    samples: [{ name: 'Fest', pitch: "I ran Instagram ads for my college fest that sold 600 tickets", tech: ['Meta Ads'], topics: ['events'] }],
  }),
  finance: profileSchema.parse({ field: 'finance', role: 'accounting', jobTitle: 'finance analyst', intro: 'a final-year B.Com student', graduation: 'May 2027', ask: 'job' }),
  engineering: profileSchema.parse({ field: 'engineering', role: 'mechanical engineering', jobTitle: 'design engineer', intro: 'a mechanical engineer with two years in tooling', ask: 'job' }),
  custom: profileSchema.parse({ field: 'custom', custom, role: 'architecture', jobTitle: 'junior architect', intro: 'a fourth-year B.Arch student' }),
};

const SITES: Record<keyof typeof PEOPLE, string> = {
  design: 'We are a branding and packaging design studio for food brands.',
  marketing: 'We run SEO, Google Ads and influencer marketing for restaurants.',
  finance: 'Chartered accountants offering statutory audit, GST and income tax filing with Tally.',
  engineering: 'Sheet metal fabrication and CNC machining, designed in SolidWorks.',
  custom: 'Residential design and urban planning since 2009.',
};

const company = (text: string) => {
  const score = scoreCompany({ text, careersText: '', emailConfidences: [] });
  return { score, facts: { name: 'Nova Works', domain: 'nova.example', description: null, homepageText: text, techStack: score.techStack, matchedKeywords: score.matchedKeywords } };
};

afterEach(() => setActiveProfile(STUDENT));

describe.each(FIELD_KEYS)('the %s field', (key) => {
  const field = fieldFor(key, custom);

  it('is complete', () => {
    expect(field.fitCheck.kinds).toHaveProperty('unclear');
    expect(field.fitCheck.good.length).toBeGreaterThan(0);
    for (const kind of Object.keys(field.fitCheck.kinds)) expect(field.fitCheck.prompt).toContain(`"${kind}"`);
    expect(field.fitCheck.prompt).toContain(`"${field.fitCheck.workKey}"`);
    for (const source of field.sources) expect(SOURCE_NAMES).toContain(source);
    for (const example of field.line.examples) expect(field.line.prompt).toContain(example);
  });

  it('gives examples that pass its own rules', () => {
    setActiveProfile(key === 'software' ? STUDENT : PEOPLE[key]);
    for (const example of field.line.examples) expect([example, validateWork(example)]).toEqual([example, { ok: true }]);
  });
});

describe.each(Object.keys(PEOPLE) as Array<keyof typeof PEOPLE>)('someone in %s', (key) => {
  it("scores a company by that field's work", () => {
    setActiveProfile(PEOPLE[key]);
    expect(company(SITES[key]).score.score).toBeGreaterThanOrEqual(3);
    expect(company('We build REST APIs in Node.js.').score.score).toBeLessThanOrEqual(0);
    // Only software companies earn points for having a product.
    expect(scoreCompany({ text: '', careersText: '', emailConfidences: [], productCompany: true }).score).toBe(0);
  });

  it('writes emails that never mention software, backend or GitHub', async () => {
    setActiveProfile(PEOPLE[key]);
    const { facts } = company(SITES[key]);
    const line = fallbackLine(facts);
    expect(validateLine(line, facts)).toEqual({ ok: true });
    const values = { ...templateValues({ lead: { name: 'Priya', personalizedLine: line }, company: facts }, PEOPLE[key].samples), senderName: 'Asha Rao', senderFirstName: 'Asha' };
    for (const name of TEMPLATE_NAMES.filter((n) => n !== 'linkedin')) {
      const email = renderTemplate(await loadTemplate(name), values);
      expect(`${email.subject} ${email.text}`).not.toMatch(/software|backend|github|computer|undefined|null \n|[{}]|\n{3}/i);
    }
  });

  it('asks the model and looks for people in that field', () => {
    setActiveProfile(PEOPLE[key]);
    const { fitCheck, line } = activeField();
    expect(`${fitCheck.prompt}${line.prompt}`).not.toMatch(/backend|computer engineering/i);
    const answer = parseFitAnswer(`{"kind":"${fitCheck.good[0]}","product":"","relevantWork":true,"reason":"Yes."}`);
    expect(fitScoreItem(answer)?.points).toBe(1);
    expect(fitScoreItem({ kind: 'other', relevantWork: false, reason: 'A bakery.' })?.points).toBe(-4);
    expect(() => parseFitAnswer('{"kind":"software_products","product":"","relevantWork":true,"reason":"x"}')).toThrow(/unexpected answer/);
    expect(decodeURIComponent(linkedinSearchLinks('Nova').leaders)).not.toContain('tech lead');
  });
});

describe('emails', () => {
  const render = async (person: Profile, name: 'initial' | 'job-initial' | 'job-followup2') => {
    setActiveProfile(person);
    const values = { ...templateValues({ lead: { name: 'Priya', personalizedLine: 'I saw that Nova audits schools.' }, company: { name: 'Nova' } }, person.samples), senderName: 'Asha Rao', senderFirstName: 'Asha' };
    return renderTemplate(await loadTemplate(name), values);
  };

  it('ask for an internship, leaving out work samples you did not list', async () => {
    const email = await render(PEOPLE.design, 'initial');
    expect(email.subject).toBe('UX design internship at Nova');
    expect(email.text).toBe(
      "Hi Priya,\n\nI'm Asha, a final-year design student looking for a UX design internship. I saw that Nova audits schools.\n\n" +
        'Would you have room for a UX design intern on your team? My portfolio is https://asha.example and my resume is attached.\n\n' +
        "If now isn't a good time, just reply and I won't follow up.\n\nThanks,\nAsha Rao",
    );
  });

  it('ask for a job, with or without a graduation date', async () => {
    const student = await render(PEOPLE.finance, 'job-initial');
    expect(student.subject).toBe('Finance analyst roles at Nova');
    expect(student.text).toContain('a final-year B.Com student graduating in May 2027.');
    expect(student.text).toContain("I'd like to join your team as a finance analyst.");
    const experienced = await render(PEOPLE.engineering, 'job-initial');
    expect(experienced.text).not.toMatch(/graduat|intern/);
    expect((await render(PEOPLE.engineering, 'job-followup2')).text).toContain("if you're hiring engineers at Nova");
  });

  it('only claims to share a tool, not a line of work', async () => {
    const match = async (text: string) => {
      setActiveProfile(PEOPLE.marketing);
      const { facts } = company(text);
      return templateValues({ lead: { name: null, personalizedLine: 'x' }, company: facts }, PEOPLE.marketing.samples).projectLine;
    };
    expect(await match('We run Meta Ads for cafes.')).toMatch(/^Like you, I work with Meta Ads\. I ran/);
    // Events are its customers' work, not its own.
    expect(await match('SEO for events companies.')).toBe('Most of my work is in Meta Ads. I ran Instagram ads for my college fest that sold 600 tickets.');
    expect(await match('Nova Works is an events company in Pune.')).toMatch(/^I ran .* tickets, which is close to your events work\.$/);
  });

  it('keeps the LinkedIn note within the free limit', async () => {
    for (const [key, person] of Object.entries(PEOPLE)) {
      setActiveProfile(person);
      const template = await loadTemplate('linkedin');
      const note = linkedinNote({ ...template, body: template.body.replace('{{senderFirstName}}', 'Asha') }, company(SITES[key as keyof typeof SITES]).facts, 'Priya');
      expect(note.length, note).toBeLessThanOrEqual(LINKEDIN_NOTE_LIMIT);
    }
  });
});

describe('finding companies', () => {
  const place = (name: string, category: string | null, basicCategory = 'shop'): OverturePlace => ({
    name, category, basicCategory, websites: [], emails: [], phones: [], street: null, locality: null, postcode: null, lat: null, lng: null,
  });

  it("uses the field's names and categories", () => {
    setActiveProfile(PEOPLE.finance);
    expect(matchesCompanyName('Shah & Mehta Chartered Accountants')).toBe(true);
    expect(matchesCompanyName('Acme Infotech')).toBe(false);
    expect(evaluateOverturePlace(place('Shah & Co', 'accountant'))).toHaveProperty('company');
    expect(evaluateOverturePlace(place('Acme', 'software_development'))).toEqual({ skipped: 'category' });
    expect(buildOverpassQuery({ south: 1, west: 2, north: 3, east: 4 })).toContain('"office"~"^(accountant|tax_advisor|');
    expect(buildOverpassQuery({ south: 1, west: 2, north: 3, east: 4 })).not.toContain('"craft"');
  });

  it('finds custom fields by the words you typed, in names and map categories', () => {
    setActiveProfile(PEOPLE.custom);
    expect(evaluateOverturePlace(place('Studio Kaan', 'architect'))).toHaveProperty('company');
    expect(evaluateOverturePlace(place('Rao Architects', null, 'professional_service'))).toHaveProperty('company');
    expect(evaluateOverturePlace(place('Rao Tyres', 'tire_shop'))).toEqual({ skipped: 'category' });
    expect(buildOverpassQuery({ south: 1, west: 2, north: 3, east: 4 })).not.toContain('"office"');
  });

  it("knows the field's leaders, and leaves software's list as it was", () => {
    expect(rolesIn('Creative Director')).toBe('Director');
    setActiveProfile(PEOPLE.design);
    expect(rolesIn('Creative Director')).toBe('Director, Creative Director');
  });
});

describe('names, endings and generic listings', () => {
  it('does not greet a mailbox word or initials as a person', () => {
    setActiveProfile(PEOPLE.finance);
    for (const name of ['Invest', 'Inquire', 'Kpcanashik', 'Jalbcf', 'Caadarsh', 'Ca Asha', 'Licvinayak', 'Msme']) expect([name, firstNameFor(name)]).toEqual([name, null]);
    for (const name of ['Shriyush', 'Harshvardhan', 'Kshitij', 'Bhagwan', 'Chintan', 'Prakash', 'Rhea', 'Siddharth', 'Krishna']) expect(firstNameFor(name)).toBe(name);
  });

  it('cuts endings that say nothing, but keeps real customers', () => {
    setActiveProfile(PEOPLE.finance);
    expect(cleanWork('handles company law compliance for companies', 'Rao')).toBe('handles company law compliance');
    expect(cleanWork('handles bookkeeping for small businesses', 'Rao')).toBe('handles bookkeeping for small businesses');
    expect(cleanWork('manages investments for individuals', 'Rao')).toBe('manages investments for individuals'); // too short without
  });

  it('skips listings named after the trade', () => {
    setActiveProfile(PEOPLE.finance);
    expect(isNonCompanyName('Chartered Accountant')).toBe(true);
    expect(isNonCompanyName('Rao & Shah Chartered Accountants')).toBe(false);
  });
});

describe('custom fields', () => {
  it('match the words however the site writes them, and treat them as text, not patterns', () => {
    const { strong } = fieldFor('custom', { name: 'r&d', siteWords: ['urban planning', 'c++ (embedded)'], nameWords: ['labs'] }).scoring;
    expect(strong[0]!.pattern.test('Urban-Planning studio')).toBe(true);
    expect(strong[0]!.pattern.test('suburban planning')).toBe(false);
    expect(strong[1]!.pattern.test('We write C++ (embedded).')).toBe(true);
  });

  it('words copied from an example are rejected', () => {
    setActiveProfile(PEOPLE.custom);
    expect(checkNotCopied('makes furniture for hotels', company(SITES.custom).facts).ok).toBe(false);
  });
});

it('lists every field but custom', () => expect(Object.keys(FIELDS)).toEqual(FIELD_KEYS.filter((key) => key !== 'custom')));
