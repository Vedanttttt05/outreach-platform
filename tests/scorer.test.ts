import { describe, expect, it } from 'vitest';
import { repriceBreakdown, scoreCompany, scoreTotals, type ScoreItem } from '../src/services/scorer.js';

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

  it('penalises having only generic or guessed emails, lightly', () => {
    expect(score('Java and Spring Boot microservices.', '', ['LOW', 'LOW']).score).toBe(3 - 1);
    expect(score('Java and Spring Boot microservices.', '', []).score).toBe(3);
  });

  it('keeps contact rules out of the fit score', () => {
    const named = score('Node.js APIs and mobile apps.', '', ['HIGH']);
    expect(named).toMatchObject({ score: 3 + 1 + 2, fitScore: 3 + 1 });
    const generic = score('Node.js APIs and mobile apps.', '', ['LOW']);
    expect(generic).toMatchObject({ score: 3 + 1 - 1, fitScore: 3 + 1 });
    expect(named.breakdown.every((item) => item.key !== undefined)).toBe(true);
  });

  it('penalises training institutes that list every stack they teach', () => {
    // Real homepages of qualified "companies" that were really course sellers.
    const institute = score(
      'IT Courses Job Assistance Courses Job Oriented Full Stack Courses Placement Assistance Node.js Python Java',
      'Internship certificate',
      ['HIGH'],
    );
    expect(institute.breakdown.at(-1)).toMatchObject({ rule: 'Training institute or course seller', points: -5 });
    expect(institute.score).toBe(3 + 2 + 2 - 5);
    expect(score("Next Batch 21 Sep. Diploma in Clinical Research. Our trainers' profiles").score).toBe(-5);

    // One stray signal isn't enough: real software companies run workshops and give certificates.
    expect(score('School ERP software, CRM software. Internship / Workshop for students. Python, Django.').score).toBe(3);
    expect(score('We build fleet management software. ISO 9001 certification. Laravel, MySQL.').score).toBe(3);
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

describe('repriceBreakdown', () => {
  it('applies the current points to breakdowns stored before rules had keys', () => {
    const stored: ScoreItem[] = [
      { rule: 'Backend tech', points: 3, detail: 'Node.js' },
      { rule: 'Only generic or guessed emails', points: -3 },
      { rule: 'Some retired rule', points: 7 },
    ];
    const repriced = repriceBreakdown(stored);
    expect(repriced).toEqual([
      { key: 'backendTech', rule: 'Backend tech', points: 3, detail: 'Node.js' },
      { key: 'onlyGenericEmails', rule: 'Only generic or guessed emails', points: -1 },
      { rule: 'Some retired rule', points: 7 },
    ]);
    expect(scoreTotals(repriced)).toEqual({ score: 3 - 1 + 7, fitScore: 3 + 7 });
  });

  it('changes nothing when the points are the same', () => {
    const { breakdown } = score('Django and REST APIs', 'We hire freshers', ['HIGH']);
    expect(repriceBreakdown(breakdown)).toEqual(breakdown);
  });
});
