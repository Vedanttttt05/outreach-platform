import { describe, expect, it } from 'vitest';
import { ORDINARY_WORDS } from '../src/config/ordinaryWords.js';
import { FIELD_KEYS, fieldFor } from '../src/config/fields/index.js';
import { lineInSentenceCase } from '../src/services/personalizer.js';
import { sentenceCase } from '../src/services/sentenceCase.js';

describe('sentenceCase', () => {
  it.each([
    ['builds Digital Shelf Analytics and Commerce Intelligence for Brands and Retailers globally', 'builds digital shelf analytics and commerce intelligence for brands and retailers globally'],
    ['builds booking software with AI Receptionist for Indian clinics', 'builds booking software with AI receptionist for Indian clinics'],
    ['builds an Engine Monitoring Platform for Electric Bus operators', 'builds an engine monitoring platform for electric bus operators'],
    ['builds AI-Native Sales Tools & E-Commerce Apps', 'builds AI-native sales tools & e-commerce apps'],
    ['answers questions for HR/IT/Finance teams', 'answers questions for HR/IT/finance teams'],
    ['builds HEALTHCARE software', 'builds healthcare software'],
    ['handles Statutory Audit and Wealth Management for Exporters', 'handles statutory audit and wealth management for exporters'],
    ['makes Sheet Metal parts by CNC Machining', 'makes sheet metal parts by CNC machining'],
    ['runs Influencer Marketing for Restaurants', 'runs influencer marketing for restaurants'],
    ["writes the Brands' own Smart Home apps", "writes the brands' own smart home apps"],
  ])('%s', (copied, normal) => {
    expect(sentenceCase(copied)).toBe(normal);
  });

  it.each([
    'builds SaaS and mobile apps with React Native, Spring Boot and a REST API',
    'builds apps with Node.js, PostgreSQL, Ruby on Rails and the MEAN stack',
    'builds iOS and Android apps for iPhone users in South East Asia',
    'builds a WhatsApp Business API platform with Power BI reports',
    'tracks Google Maps rankings and Google Business Profiles',
    'builds Microsoft Dynamics 365 Business Central add-ons',
    'signs people in with Face ID on SQL Server',
    'runs Google Ads and Meta Ads in After Effects',
    'builds Industry 4.0 software for Tally and Zoho Books users',
    'builds the app of Axis Bank and Anna University',
    'builds a portal for the Ministry of Tourism',
    'builds B2B software called Zentrova for Fortune 500 companies',
  ])('keeps names and short forms: %s', (line) => {
    expect(sentenceCase(line)).toBe(line);
  });

  it("keeps the company's own name, also when it's made of ordinary words", () => {
    expect(sentenceCase('builds Smart Shop, a Billing App', 'Smart Shop')).toBe('builds Smart Shop, a billing app');
  });

  it('has only words in small letters in its list', () => {
    expect([...ORDINARY_WORDS].filter((word) => !/^[a-z]{2,}$/.test(word))).toEqual([]);
  });
});

describe('the topics of every field', () => {
  // Names that are a capital and small letters only: nothing in how they're written tells them from an ordinary word.
  const NAMES = [
    'Python', 'Django', 'Flask', 'Java', 'Spring Boot', 'Go', 'Ruby on Rails', 'Laravel', 'Android', 'Flutter', 'React Native',
    'Figma', 'Photoshop', 'After Effects', 'Webflow', 'Google Ads', 'Meta Ads', 'Google Analytics', 'Tally', 'Zoho Books', 'Xero', 'Revit',
  ];

  it.each(FIELD_KEYS.filter((key) => key !== 'custom'))('%s: names stay, kinds of work go in small letters', (key) => {
    const { strong, related } = fieldFor(key, { name: '', siteWords: [], nameWords: [] }).scoring;
    const labels = [...strong, ...related].map(({ label }) => label);
    const inSentence = (label: string) => (/^[A-Z][a-z]+(?: |$)/.test(label) && !NAMES.includes(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);
    expect(labels.map((label) => sentenceCase(`does ${label} work`))).toEqual(labels.map((label) => `does ${inSentence(label)} work`));
  });
});

describe('lineInSentenceCase', () => {
  it("changes what comes after the company's name, and nothing before it", () => {
    expect(lineInSentenceCase('I saw that Digital Brands builds Smart Kiosk Software for Hotels.', { name: 'Digital Brands Pvt. Ltd.' })).toBe(
      'I saw that Digital Brands builds smart kiosk software for hotels.',
    );
  });

  it('leaves a line that starts in another way', () => {
    const line = 'Digital Brands makes Smart Kiosk Software for Hotels.';
    expect(lineInSentenceCase(line, { name: 'Digital Brands' })).toBe(line);
  });
});
