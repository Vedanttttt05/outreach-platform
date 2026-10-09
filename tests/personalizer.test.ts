import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPrompt,
  checkNotCopied,
  cleanLine,
  cleanWork,
  fallbackLine,
  topServiceOrTech,
  validateLine,
  validateWork,
  writeOpeningLine,
  type CompanyFacts,
} from '../src/services/personalizer.js';

// A real qualified company, as stored after enrichment.
const bharat: CompanyFacts = {
  name: 'Bharat-Software',
  domain: 'bharatsoftware.com',
  description: 'AI-powered Transport Management Software Optimize Fleet Operations, Vehicle allocation, Generate invoices.',
  matchedKeywords: ['Laravel', 'REST API', 'MySQL', 'Digital marketing', 'Internships'],
  techStack: ['Laravel', 'REST API', 'MySQL'],
  homepageText:
    'Logistics Software Fleet Management Software Transport Software Warehouse Software Packers And Movers Software ' +
    'API Fastag API Integration Vahan API Integration DL Verification API e-Way Automation School ERP',
};

describe('cleanLine', () => {
  it.each([
    ['"Saw that Acme builds fleet software."', 'Saw that Acme builds fleet software.'],
    ["Here's an opening line: Saw that Acme builds fleet software", 'Saw that Acme builds fleet software.'],
    ['<think>hmm</think>\n\nNoticed Acme builds school ERP.\nSecond line', 'Noticed Acme builds school ERP.'],
    ["'Saw that Acme serves its clients' fleets.'", "Saw that Acme serves its clients' fleets."],
  ])('%s', (raw, expected) => {
    expect(cleanLine(raw)).toBe(expected);
  });
});

describe('validateLine', () => {
  const good = 'Saw that Bharat Software builds fleet and transport management software with Fastag and Vahan API integrations.';

  it('accepts a specific line built from the facts', () => {
    expect(validateLine(good, bharat)).toEqual({ ok: true });
    expect(validateLine('Noticed you build internal tools for logistics and warehouse teams.', bharat)).toEqual({ ok: true });
  });

  it.each([
    [`${good} ${good}`, /too long/],
    ['Saw your fleet software.', /too short/],
    ['Saw that Bharat Software builds fleet management software for transporters!', /exclamation/],
    ['Saw that Bharat Software builds "smart" fleet management software for transporters.', /quotation/],
    ['Saw that [Company] builds fleet management software for transporters.', /placeholder/],
    ['I came across Bharat Software and its fleet management software for transporters.', /came across/],
    ['Saw that Bharat Software builds innovative fleet management software for transporters.', /innovative/],
    ['Saw that Bharat Software builds fleet software, and I want an internship there.', /internship/],
    ['Saw that Bharat Software builds fleet software. It looks useful for transporters.', /more than one sentence/],
  ])('rejects %s', (line, reason) => {
    const result = validateLine(line, bharat);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it('rejects technologies and names that are not in what we know (hallucinations)', () => {
    const result = validateLine('Saw that Bharat Software builds fleet management dashboards with React and AWS.', bharat);
    expect(result).toEqual({ ok: false, reason: "mentions React, AWS, which isn't in what we know about them" });
  });

  it('rejects lines that only say generic things', () => {
    expect(validateLine('Noticed Bharat Software builds software solutions for its clients.', bharat)).toEqual({
      ok: false,
      reason: 'nothing specific to this company',
    });
  });
});

describe('cleanWork', () => {
  it.each([
    ['builds fleet management software for transporters.', 'builds fleet management software for transporters'],
    ['"Builds fleet software"', 'builds fleet software'],
    // The model repeats the start of the sentence it was asked to finish.
    ['I saw that Bharat-Software builds fleet software', 'builds fleet software'],
    ['Bharat-Software builds fleet software', 'builds fleet software'],
    ['Bharat Software Pvt Ltd builds fleet software', 'builds fleet software'],
    ['The company makes school ERP software', 'makes school ERP software'],
    ['helps build fleet software for transporters', 'builds fleet software for transporters'],
    ['helps transporters track their fleets', 'helps transporters track their fleets'],
  ])('%s', (raw, expected) => {
    expect(cleanWork(raw, 'Bharat-Software Pvt. Ltd.')).toBe(expected);
  });
});

describe('validateWork', () => {
  it('accepts a short, plain phrase', () => {
    expect(validateWork('builds fleet management software for transporters')).toEqual({ ok: true });
    expect(validateWork('helps transporters manage fleets and invoices')).toEqual({ ok: true });
  });

  it.each([
    ['offers fleet management software', /doesn't start with/],
    ['builds fleet management software for transporters and for packers and movers in every city', /too long/],
    ['builds software', /too short/],
    ['builds fleet management solutions for transporters', /uses "solutions"/],
    ['builds AI-powered fleet software for transporters', /uses "AI-powered"/],
    ['builds software for various industries', /uses "various"/],
    ['builds fleet software for transporters like you', /uses "you"/],
    ['builds fleet, warehouse, school, and transport software', /lists too many things/],
  ])('rejects %s', (work, reason) => {
    const result = validateWork(work);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });
});

describe('checkNotCopied', () => {
  it("rejects the prompt's example words when the company's site doesn't use them", () => {
    expect(checkNotCopied('makes billing software for clinics', bharat)).toEqual({
      ok: false,
      reason: "mentions billing, clinics, which isn't in what we know about them",
    });
    // "management" is in an example, but Bharat's site uses it too.
    expect(checkNotCopied('builds fleet management software for transporters', bharat)).toEqual({ ok: true });
  });
});

describe('fallback line', () => {
  it('names the most specific technologies first', () => {
    expect(fallbackLine(bharat)).toBe('I saw that Bharat-Software works on Laravel and MySQL projects.');
    const shop = { ...bharat, name: 'Acme Infotech Pvt. Ltd.', techStack: ['Backend', 'Full stack', 'Django', 'Flutter'], matchedKeywords: [] };
    expect(fallbackLine(shop)).toBe('I saw that Acme Infotech works on Django and Flutter projects.');
  });

  it('reads generic labels naturally and falls back to a service, then to "software"', () => {
    expect(topServiceOrTech({ ...bharat, techStack: ['Full stack'], matchedKeywords: [] })).toBe('full-stack');
    const noTech = { ...bharat, techStack: [], matchedKeywords: [] };
    expect(topServiceOrTech({ ...noTech, homepageText: 'We do website development' })).toBe('web development');
    expect(topServiceOrTech({ ...noTech, description: null, homepageText: 'ERP software for schools' })).toBe('ERP and CRM');
    expect(topServiceOrTech({ ...noTech, description: null, homepageText: null })).toBe('software');
  });
});

describe('writeOpeningLine', () => {
  afterEach(() => vi.unstubAllGlobals());

  const ollamaReplies = (...replies: Array<string | Error>) => {
    const fetchMock = vi.fn(async () => {
      const next = replies.shift();
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify({ response: next }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };
  const promptOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string).prompt as string;

  it('puts the model\'s phrase into a sentence you would write', async () => {
    ollamaReplies('builds fleet management software with Fastag API integrations');
    expect(await writeOpeningLine(bharat, true)).toEqual({
      line: 'I saw that Bharat-Software builds fleet management software with Fastag API integrations.',
      source: 'OLLAMA',
      rejected: [],
    });
  });

  it('retries once, telling the model why its answer was rejected', async () => {
    const fetchMock = ollamaReplies(
      'Bharat Software offers innovative transport solutions for various industries.',
      'builds transport and warehouse management software',
    );
    const result = await writeOpeningLine(bharat, true);
    expect(result).toMatchObject({ source: 'OLLAMA', line: 'I saw that Bharat-Software builds transport and warehouse management software.' });
    expect(result.rejected).toHaveLength(1);
    expect(promptOf(fetchMock.mock.calls[1]!)).toContain("Your previous answer was rejected (doesn't start with builds");
  });

  it('checks the whole line for made-up facts', async () => {
    ollamaReplies('builds fleet dashboards with Angular and AWS', 'builds fleet software with Fastag and Vahan API integrations');
    const result = await writeOpeningLine(bharat, true);
    expect(result.rejected[0]).toMatch(/^mentions Angular, AWS/);
    expect(result.line).toBe('I saw that Bharat-Software builds fleet software with Fastag and Vahan API integrations.');
  });

  it('falls back to the rule-based line after two bad answers or when Ollama is down', async () => {
    ollamaReplies('Great software.', 'Great software!');
    expect(await writeOpeningLine(bharat, true)).toMatchObject({ source: 'FALLBACK', line: fallbackLine(bharat) });

    ollamaReplies(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }));
    const down = await writeOpeningLine(bharat, true);
    expect(down.source).toBe('FALLBACK');
    expect(down.error).toBe('fetch failed');
  });

  it("doesn't call Ollama when it isn't available", async () => {
    const fetchMock = ollamaReplies();
    expect((await writeOpeningLine(bharat, false)).source).toBe('FALLBACK');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives the model the facts, but not the scoring-only "Internships" keyword', () => {
    const prompt = buildPrompt(bharat);
    expect(prompt).toContain('Company: Bharat-Software');
    expect(prompt).toContain('Technologies and topics found on their site: Laravel, REST API, MySQL, Digital marketing');
    expect(prompt).not.toContain('Internships');
  });
});
