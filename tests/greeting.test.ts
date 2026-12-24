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

const ACME = { name: 'Acme' };

/** A contact as it's stored when only the address is known: the name is read off it. */
const readOff = (email: string): GreetedContact => ({ name: personNameFromLocal(email.slice(0, email.indexOf('@'))), email, emailSource: 'SCRAPED_SITE', nameByHand: false });
const greetings = (emails: string[]) => Object.fromEntries(emails.map((email) => [email, greetedName(readOff(email), ACME)]));

/** The first line of every email for this contact: first emails and follow-ups, for an internship and a job. */
async function firstLines(contact: GreetedContact, company = ACME): Promise<string[]> {
  const lead = { ...contact, personalizedLine: 'I saw that Acme builds fleet software.' };
  const values = { ...templateValues({ lead, company: { ...company, openRole: null } }, STUDENT.samples), senderName: 'Asha Rao', senderFirstName: 'Asha' };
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
      expect([field, ...['enq@a.in', 'link@a.in', 'meera@a.in'].map((email) => greetedName(readOff(email), ACME))]).toEqual([field, null, null, 'Meera']);
    }
  });
});

describe('a name from somewhere else', () => {
  const contact = (name: string, email: string, more: Partial<GreetedContact> = {}): GreetedContact => ({ name, email, emailSource: 'SCRAPED_SITE', nameByHand: false, ...more });

  it('is used with a surname, however rare the first name', () => {
    expect(greetedName(contact('Tejomayee Rao', 'tejomayee@a.in'), ACME)).toBe('Tejomayee');
    expect(greetedName(contact('Devyaani Raao', 'devyaani@a.in', { emailSource: 'HUNTER' }), ACME)).toBe('Devyaani');
    expect(greetedName(contact('Zoë O’Neil', 'z@a.in'), ACME)).toBe('Zoë');
    expect(greetedName(contact('MEERA RAO', 'meera@a.in'), ACME)).toBe('Meera');
    // This address was made from the name, not the other way round.
    expect(greetedName(contact('Rituvardhan Rao', 'rituvardhan.rao@a.in', { emailSource: 'NAME_PATTERN' }), ACME)).toBe('Rituvardhan');
  });

  it('is not used without one, or when it is no name at all', () => {
    expect(greetedName(contact('Innovation', 'innovation@a.in', { emailSource: 'HUNTER' }), ACME)).toBeNull();
    expect(greetedName(contact('Rituvardhan Rao', 'rituvardhan.rao@a.in', { emailSource: 'HUNTER' }), ACME)).toBeNull();
    expect(greetedName(contact('Grc Advisory', 'grc@a.in'), ACME)).toBeNull();
    expect(greetedName(contact('ACME Limited', 'acme@a.in', { emailSource: 'NAME_PATTERN' }), ACME)).toBeNull();
    expect(greetedName(contact('R Sharma', 'r.sharma@a.in'), ACME)).toBeNull();
    expect(greetedName(contact('there', 'info@a.in'), ACME)).toBeNull();
    expect(greetedName({ name: null }, null)).toBeNull();
  });

  it('greets people found on LinkedIn by the same rule', async () => {
    const shipped = await loadTemplate('linkedin');
    const template = { ...shipped, body: shipped.body.replace('{{senderFirstName}}', 'Asha') };
    const company = { name: 'Acme', domain: 'acme.in', description: null, matchedKeywords: [], techStack: ['Node.js'], homepageText: null };
    expect(linkedinNote(template, company, 'Tejomayee Rao')).toMatch(/^Hi Tejomayee,/);
    for (const none of ['Enq', 'Acme Bikes', 'Our Story', 'LinkedIn Profile']) expect(linkedinNote(template, company, none)).toMatch(/^Hi there,/);
  });
});

describe('a name read off a page', () => {
  const at = (company: string) => (name: string) => greetedName({ name, email: 'x@a.in', emailSource: 'NAME_PATTERN', nameByHand: false }, { name: company });
  const each = (names: string[], company = 'Acme') => Object.fromEntries(names.map((name) => [name, at(company)(name)]));
  const nobody = (names: string[]) => Object.fromEntries(names.map((name) => [name, null]));

  it('is not used when it holds a team or page word', () => {
    const headings = [
      'Rideinstep Team', 'Our Story', 'Read More', 'Asha Team', 'Our Vision', 'About Us', 'Follow Us On', 'View LinkedIn Profile', 'Quick Links', 'Get In Touch',
      'Popular Guides', 'White Label Marketplace', 'What’s Next', 'Home Page', 'Best Price', 'Customer Support', 'Rahul Careers', 'Chief Financial Officer', 'Failed Go-Lives',
      'Zubayra HR', 'Zubayra Mumbai',
    ];
    expect(each(headings)).toEqual(nobody(headings));
  });

  it("is not used when it starts with the company's own name, however that is written", () => {
    expect(each(['Rideinstep Bikes', 'Ride In Step', 'RIDEINSTEP Kondapur'], 'RideInStep')).toEqual(nobody(['Rideinstep Bikes', 'Ride In Step', 'RIDEINSTEP Kondapur']));
    // Without what every company calls itself: nobody says "Technology Solutions Private Limited".
    expect(at('RideInStep Technology Solutions Pvt. Ltd.')('Rideinstep Kondapur')).toBeNull();
    expect(at('Asha Health')('Asha Health')).toBeNull();
    expect(at('Zubayra & Kale - Web Design in Pune')('Zubayra Kale')).toBeNull();
  });

  it('is used for people whose names only look like that', () => {
    const people = { 'Tejomayee Rao': 'Tejomayee', 'Rahul More': 'Rahul', 'Zubayra More': 'Zubayra', 'Zubayra Key': 'Zubayra', 'Devyaani Page': 'Devyaani', 'Story Raao': 'Story', 'Rohan HR': 'Rohan', 'Rohan CS': 'Rohan', 'Asha Sale': 'Asha', 'Asha Kale Pune': 'Asha' };
    expect(each(Object.keys(people))).toEqual(people);
    // The company's name is part of theirs, or the company is called after them.
    expect(at('Go')('Gopal Rao')).toBe('Gopal');
    expect(at('Rao Infotech')('Tejomayee Rao')).toBe('Tejomayee');
    expect(at('Asha Infotech')('Asha Kale')).toBe('Asha');
    expect(greetedName({ name: 'Tejomayee Rao' }, null)).toBe('Tejomayee');
  });

  it('is decided the same way in every line of work', () => {
    for (const field of FIELD_KEYS) {
      setActiveProfile(profileSchema.parse({ ...STUDENT, field }));
      expect([field, each(['Rideinstep Team', 'Rideinstep Bikes', 'Our Story', 'Read More', 'Tejomayee Rao'], 'RideInStep')]).toEqual([
        field, { 'Rideinstep Team': null, 'Rideinstep Bikes': null, 'Our Story': null, 'Read More': null, 'Tejomayee Rao': 'Tejomayee' },
      ]);
    }
  });

  it('starts every email with "Hi there," when in doubt, follow-ups too, and stays off the "To" line', async () => {
    const company = { name: 'RideInStep' };
    for (const name of ['Rideinstep Team', 'Rideinstep Bikes', 'Our Story', 'Read More']) {
      const contact: GreetedContact = { name, email: 'our.story@a.in', emailSource: 'NAME_PATTERN', nameByHand: false };
      expect(await firstLines(contact, company)).toEqual(['Hi there,']);
      expect(recipientName(contact, company)).toBeNull();
      expect(greetedName({ ...contact, nameByHand: true }, company)).toBe(name.split(' ')[0]); // you typed it
    }
    expect(await firstLines({ name: 'Tejomayee Rao' }, company)).toEqual(['Hi Tejomayee,']);
  });
});

describe('a name you typed', () => {
  it('is always used', () => {
    for (const name of ['Zubayra', 'Link', 'Dev']) expect(greetedName({ ...readOff(`${name.toLowerCase()}@a.in`), name, nameByHand: true }, ACME)).toBe(name);
    expect(greetedName({ ...readOff('enq@a.in'), name: null, nameByHand: true }, ACME)).toBeNull();
  });

  it('survives Recalculate, where a name read off a shared mailbox goes', () => {
    const dev = { email: 'dev@acme.in', name: 'Dev', role: null, emailSource: 'SCRAPED_SITE', confidence: 'HIGH' } as const;
    expect(regradeContact({ ...dev, nameByHand: true }, 'Acme').name).toBe('Dev');
    expect(regradeContact(dev, 'Acme').name).toBeNull();
  });
});

it('leaves a doubtful name off the "To" line too', () => {
  const to = (contact: GreetedContact) =>
    buildEmail({ company: null, ...contact, emailLogs: [], subject: null, lastMessageId: null } as unknown as OutreachLead, 'FOLLOWUP_1', { subject: null, text: 'Hi', html: '<p>Hi</p>' }, '<1@a.in>').to;
  expect(to(readOff('enq@acme.in'))).toEqual({ email: 'enq@acme.in', name: null });
  expect(to(readOff('priya.shah@acme.in'))).toEqual({ email: 'priya.shah@acme.in', name: 'Priya Shah' });
  expect(to({ ...readOff('priya.shah@acme.in'), company: { name: 'Priya Shah' } } as GreetedContact)).toEqual({ email: 'priya.shah@acme.in', name: null });
  expect(recipientName({ ...readOff('enq@acme.in'), name: 'Zubayra', nameByHand: true }, ACME)).toBe('Zubayra');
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
