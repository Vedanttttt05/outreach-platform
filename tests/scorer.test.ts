import { describe, expect, it } from 'vitest';
import { scoreCompany } from '../src/services/scorer.js';

const score = (text: string, careersText = '', emailConfidences: Array<'HIGH' | 'MEDIUM' | 'LOW'> = ['MEDIUM']) =>
  scoreCompany({ text, careersText, emailConfidences });

describe('scoreCompany', () => {
  it('adds up backend, app, internship and named-email points', () => {
    const result = score(
      'We build SaaS products with Node.js, PostgreSQL and React Native.',
      'We hire interns every summer.',
      ['HIGH', 'LOW'],
    );
    expect(result.score).toBe(3 + 1 + 2 + 2);
    expect(result.breakdown.map((b) => b.rule)).toEqual([
      'Backend tech',
      'App/product development',
      'Careers page mentions interns/freshers',
      'Named or leader email',
    ]);
    expect(result.matchedKeywords).toEqual(expect.arrayContaining(['Node.js', 'PostgreSQL', 'SaaS', 'React Native', 'Internships']));
    expect(result.mentionsInternship).toBe(true);
  });

  it('penalises CMS-only shops, but not when backend work is mentioned too', () => {
    expect(score('Beautiful WordPress and Shopify websites.').score).toBe(-3);
    expect(score('WordPress sites and custom Django backends.').score).toBe(3);
  });

  it('penalises marketing agencies without development services', () => {
    expect(score('Digital marketing, SEO and social media marketing.').score).toBe(-2);
    expect(score('Digital marketing, SEO and website development.').score).toBe(0);
  });

  it('penalises having only generic or guessed emails', () => {
    expect(score('Java and Spring Boot microservices.', '', ['LOW', 'LOW']).score).toBe(3 - 3);
    expect(score('Java and Spring Boot microservices.', '', []).score).toBe(3);
  });

  it('only counts the internship bonus on the careers page', () => {
    expect(score('Internship programs for students', '').mentionsInternship).toBe(false);
    expect(score('', 'Openings for freshers').mentionsInternship).toBe(true);
    expect(score('', 'Contact our international team').mentionsInternship).toBe(false);
  });

  it.each([
    ['Our stack: Node.js, Go, Python', ['Node.js', 'Go', 'Python']],
    ['Let us go further. Go to our blog.', []],
    ['Express your ideas. Built on Express.js', ['Express.js']],
    ['Spring sale! Built with Spring Boot', ['Spring Boot']],
    ['We mean business. MERN and MEAN stack experts', ['MERN', 'MEAN stack']],
    ['JavaScript, Java Script and TypeScript', []],
    ['Visit example.net or hire ASP.NET and C# developers', ['.NET', 'C#']],
    ['PHP developers and Laravel', ['Laravel', 'PHP development']],
  ])('reads ambiguous tech words carefully: %s', (text, expected) => {
    const backend = score(text).breakdown.find((b) => b.rule === 'Backend tech')?.detail?.split(', ') ?? [];
    expect(backend.sort()).toEqual([...expected].sort());
  });
});
