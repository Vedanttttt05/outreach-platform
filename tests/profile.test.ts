import { afterEach, describe, expect, it } from 'vitest';
import { activeField, fieldId, profile, profileSchema, setActiveProfile } from '../src/services/activeProfile.js';
import { changesField, parseProfile, previewProfile } from '../src/services/profile.js';
import { UserError } from '../src/utils/errors.js';
import { STUDENT } from './profile.setup.js';

afterEach(() => setActiveProfile(STUDENT));

const marketer = { field: 'marketing', role: 'marketing', jobTitle: 'marketing executive', intro: 'a final-year BBA student' };

describe('parseProfile', () => {
  it('fills in what may be left out', () => {
    expect(parseProfile({ ...marketer, links: { github: '', portfolio: '' } })).toMatchObject({ ask: 'internship', graduation: '', links: {}, samples: [], templates: {} });
    // The sample for when none matches is a choice: samples saved before it existed stay valid.
    const sample = { name: 'Fest', pitch: 'I ran ads for my college fest.' };
    expect(parseProfile({ ...marketer, samples: [sample, { ...sample, fallback: true }] }).samples.map(({ fallback }) => fallback)).toEqual([undefined, true]);
  });

  it('says what is missing', () => {
    expect(() => parseProfile({ field: 'design' })).toThrow('Still needed: the kind of work, the job title, who you are.');
    expect(() => parseProfile({ ...marketer, field: 'custom' })).toThrow(/your field's name, words their websites use, words in their names/);
  });

  it('turns down links that are not web pages, unknown templates and broken ones', () => {
    expect(() => parseProfile({ ...marketer, links: { portfolio: 'javascript:alert(1)' } })).toThrow(UserError);
    expect(() => parseProfile({ ...marketer, links: { portfolio: 'asha.example' } })).toThrow(/full link/);
    expect(() => parseProfile({ ...marketer, templates: { '../.env': 'x' } })).toThrow(/isn't one of the templates/);
    expect(() => parseProfile({ ...marketer, templates: { initial: 'Hi {{firstName}}' } })).toThrow(/Subject/);
  });
});

describe('changesField', () => {
  const next = (patch: object) => profileSchema.parse({ ...marketer, ...patch });
  const custom = { name: 'architecture', siteWords: ['urban planning'], nameWords: ['architects'] };

  it('is only about which companies fit', () => {
    setActiveProfile(next({}));
    expect(changesField(next({ role: 'brand', ask: 'job' }))).toBe(false);
    expect(changesField(next({ field: 'design' }))).toBe(true);
    // Words left over from trying a custom field don't count in another one.
    expect(changesField(next({ custom }))).toBe(false);
  });

  it('includes a custom field’s words', () => {
    setActiveProfile(next({ field: 'custom', custom }));
    const before = fieldId();
    const other = next({ field: 'custom', custom: { ...custom, siteWords: ['landscape'] } });
    expect(changesField(other)).toBe(true);
    setActiveProfile(other);
    expect(fieldId()).not.toBe(before);
  });
});

describe('previewProfile', () => {
  it('shows the email without changing who you are', async () => {
    const { subject, text } = await previewProfile(parseProfile(marketer));
    expect(subject).toBe('Marketing internship at Acme');
    expect(text).toContain('a final-year BBA student looking for a marketing internship. I saw that Acme runs social media campaigns for ice cream parlours.');
    expect(profile()).toEqual(STUDENT);
    expect(activeField().key).toBe('software');
  });

  it('uses your own wording and names a placeholder it does not know', async () => {
    const own = (body: string) => previewProfile(parseProfile({ ...marketer, templates: { initial: `Subject: Hello\n\n${body}` } }));
    expect((await own('Hi {{firstName}}')).text).toBe('Hi Priya');
    await expect(own('Hi {{nickname}}')).rejects.toThrow(/unknown placeholder \{\{nickname\}\}/);
    expect(profile()).toEqual(STUDENT); // put back after an error too
  });
});
