import { describe, expect, it } from 'vitest';
import { FIELD_KEYS } from '../src/config/fields/index.js';
import { FIRST_NAMES, isFirstName } from '../src/config/firstNames.js';
import { GENERIC_MAILBOXES, HIRING_MAILBOXES } from '../src/config/keywords.js';
import { profileSchema, setActiveProfile } from '../src/services/activeProfile.js';
import { greetedName, linkedinNote, recipientName, templateValues, type GreetedContact } from '../src/services/composer.js';
import { isRoleWord, personNameFromLocal } from '../src/services/emailExtractor.js';
import { buildEmail, type OutreachLead } from '../src/services/outreach.js';
import { regradeContact } from '../src/services/rescore.js';
import { loadTemplate, renderTemplate, TEMPLATE_NAMES } from '../src/services/template.js';
import { STUDENT } from './profile.setup.js';

/** A contact as it's stored when only the address is known: the name is read off it. */
const readOff = (email: string): GreetedContact => ({ name: personNameFromLocal(email.slice(0, email.indexOf('@'))), email, emailSource: 'SCRAPED_SITE', nameByHand: false });
const greetings = (emails: string[]) => Object.fromEntries(emails.map((email) => [email, greetedName(readOff(email))]));

/** The first line of every email for this contact: first emails and follow-ups, for an internship and a job. */
async function firstLines(contact: GreetedContact): Promise<string[]> {
  const lead = { ...contact, personalizedLine: 'I saw that Acme builds fleet software.' };
  const values = { ...templateValues({ lead, company: { name: 'Acme', openRole: null } }, STUDENT.samples), senderName: 'Asha Rao', senderFirstName: 'Asha' };
  const emails = TEMPLATE_NAMES.filter((name) => name !== 'linkedin');
  const lines = await Promise.all(emails.map(async (name) => renderTemplate(await loadTemplate(name), values).text.split('\n')[0]!));
  return [...new Set(lines)];
}

describe('a name read off the address', () => {
  it('greets enq@ and link@ with "Hi there," in every email, follow-ups too', async () => {
    for (const email of ['enq@acme.in', 'link@acme.in']) {
      expect(readOff(email).name).toMatch(/^(Enq|Link)$/); // still stored that way, as for contacts emailed before
      expect(await firstLines(readOff(email))).toEqual(['Hi there,']);
    }
    expect(await firstLines(readOff('rahul@acme.in'))).toEqual(['Hi Rahul,']);
  });

  it('is used when it is a common first name, alone or with a surname', () => {
    expect(greetings(['rahul@a.in', 'priya.shah@a.in', 'zainab_k@a.in', 'francisco.lima@a.com', 'wei@a.cn', 'smruti@a.in'])).toEqual({
      'rahul@a.in': 'Rahul', 'priya.shah@a.in': 'Priya', 'zainab_k@a.in': 'Zainab', 'francisco.lima@a.com': 'Francisco', 'wei@a.cn': 'Wei', 'smruti@a.in': 'Smruti',
    });
  });

  it('is not used for words, abbreviations, brands, places, surnames, and names run together', () => {
    const doubtful = [
      'market@a.in', 'claims@a.in', 'none@a.in', 'contracting@a.in', 'carrer@a.in', 'marcom@a.in', 'acc@a.in', 'zoho@a.in', 'sydney@a.com', 'perth@a.com',
      'agarwal@a.in', 'kumar.asha@a.in', 'enq.usa@a.in', 'tell.us@a.in', 'ashakale@a.in', 'tejomayee@a.in',
    ];
    expect(greetings(doubtful)).toEqual(Object.fromEntries(doubtful.map((email) => [email, null])));
  });

  it('is decided the same way in every line of work', () => {
    for (const field of FIELD_KEYS) {
      setActiveProfile(profileSchema.parse({ ...STUDENT, field }));
      expect([field, greetedName(readOff('enq@a.in')), greetedName(readOff('link@a.in')), greetedName(readOff('meera@a.in'))]).toEqual([field, null, null, 'Meera']);
    }
  });
});

describe('a name from somewhere else', () => {
  const contact = (name: string, email: string, more: Partial<GreetedContact> = {}): GreetedContact => ({ name, email, emailSource: 'SCRAPED_SITE', nameByHand: false, ...more });

  it('is used with a surname, however rare the first name', () => {
    expect(greetedName(contact('Tejomayee Rao', 'tejomayee@a.in'))).toBe('Tejomayee');
    expect(greetedName(contact('Devyaani Raao', 'devyaani@a.in', { emailSource: 'HUNTER' }))).toBe('Devyaani');
    expect(greetedName(contact('Zoë O’Neil', 'z@a.in'))).toBe('Zoë');
    expect(greetedName(contact('MEERA RAO', 'meera@a.in'))).toBe('Meera');
    // This address was made from the name, not the other way round.
    expect(greetedName(contact('Rituvardhan Rao', 'rituvardhan.rao@a.in', { emailSource: 'NAME_PATTERN' }))).toBe('Rituvardhan');
  });

  it('is not used without one, or when it is no name at all', () => {
    expect(greetedName(contact('Innovation', 'innovation@a.in', { emailSource: 'HUNTER' }))).toBeNull();
    expect(greetedName(contact('Rituvardhan Rao', 'rituvardhan.rao@a.in', { emailSource: 'HUNTER' }))).toBeNull();
    expect(greetedName(contact('Grc Advisory', 'grc@a.in'))).toBeNull();
    expect(greetedName(contact('ACME Limited', 'acme@a.in', { emailSource: 'NAME_PATTERN' }))).toBeNull();
    expect(greetedName(contact('R Sharma', 'r.sharma@a.in'))).toBeNull();
    expect(greetedName(contact('there', 'info@a.in'))).toBeNull();
    expect(greetedName({ name: null })).toBeNull();
  });

  it('greets people found on LinkedIn by the same rule', async () => {
    const shipped = await loadTemplate('linkedin');
    const template = { ...shipped, body: shipped.body.replace('{{senderFirstName}}', 'Asha') };
    const company = { name: 'Acme', domain: 'acme.in', description: null, matchedKeywords: [], techStack: ['Node.js'], homepageText: null };
    expect(linkedinNote(template, company, 'Tejomayee Rao')).toMatch(/^Hi Tejomayee,/);
    expect(linkedinNote(template, company, 'Enq')).toMatch(/^Hi there,/);
  });
});

describe('a name you typed', () => {
  it('is always used', () => {
    for (const name of ['Zubayra', 'Link', 'Dev']) expect(greetedName({ ...readOff(`${name.toLowerCase()}@a.in`), name, nameByHand: true })).toBe(name);
    expect(greetedName({ ...readOff('enq@a.in'), name: null, nameByHand: true })).toBeNull();
  });

  it('survives Recalculate, where a name read off a shared mailbox goes', () => {
    const dev = { email: 'dev@acme.in', name: 'Dev', role: null, emailSource: 'SCRAPED_SITE', confidence: 'HIGH' } as const;
    expect(regradeContact({ ...dev, nameByHand: true }, 'Acme').name).toBe('Dev');
    expect(regradeContact(dev, 'Acme').name).toBeNull();
  });
});

it('leaves a doubtful name off the "To" line too', () => {
  const to = (contact: GreetedContact) =>
    buildEmail({ ...contact, company: null, emailLogs: [], subject: null, lastMessageId: null } as unknown as OutreachLead, 'FOLLOWUP_1', { subject: null, text: 'Hi', html: '<p>Hi</p>' }, '<1@a.in>').to;
  expect(to(readOff('enq@acme.in'))).toEqual({ email: 'enq@acme.in', name: null });
  expect(to(readOff('priya.shah@acme.in'))).toEqual({ email: 'priya.shah@acme.in', name: 'Priya Shah' });
  expect(recipientName({ ...readOff('enq@acme.in'), name: 'Zubayra', nameByHand: true })).toBe('Zubayra');
});

describe('the list of first names', () => {
  it('holds no mailbox words, places or everyday words', () => {
    expect([...FIRST_NAMES].filter((name) => isRoleWord(name) || !/^[a-z]{2,}$/.test(name))).toEqual([]);
    const words = [...GENERIC_MAILBOXES, ...HIRING_MAILBOXES, 'enq', 'link', 'market', 'page', 'sydney', 'paris', 'thane', 'kalyan', 'angel', 'art', 'bill', 'crystal', 'hope', 'meet', 'om', 'prince', 'ruby', 'sri', 'star', 'uri'];
    expect(words.filter(isFirstName)).toEqual([]);
  });

  it('reads accents and capitals', () => {
    expect(['José', 'PRIYA', 'Zoë', 'Anne-Marie'].map(isFirstName)).toEqual([true, true, true, true]);
  });
});
