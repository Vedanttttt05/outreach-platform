import { afterEach, describe, expect, it, vi } from 'vitest';
import { boardIn, boardPage, careersLinks, readBoard, type BoardRef } from '../src/services/jobBoards.js';
import { linksIn, watchFrom } from '../src/services/watchlist.js';

describe('finding a company’s job board', () => {
  it('knows the boards by any of their links', () => {
    const boards: Array<[string, BoardRef | null]> = [
      ['https://boards.greenhouse.io/acme', { board: 'greenhouse', handle: 'acme' }],
      ['https://job-boards.eu.greenhouse.io/acme/jobs/123', { board: 'greenhouse', handle: 'acme' }],
      ['<script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>', { board: 'greenhouse', handle: 'acme' }],
      ['<iframe src="https://boards.greenhouse.io/embed/job_app?token=1&amp;for=acme"></iframe>', { board: 'greenhouse', handle: 'acme' }],
      ['fetch("https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true")', { board: 'greenhouse', handle: 'acme' }],
      ['{"url":"https:\\/\\/jobs.lever.co\\/acme"}', { board: 'lever', handle: 'acme' }],
      ['https://api.lever.co/v0/postings/acme?mode=json', { board: 'lever', handle: 'acme' }],
      ['https://jobs.eu.lever.co/acme', { board: 'lever-eu', handle: 'acme' }],
      ['https://jobs.ashbyhq.com/Acme%20Labs/embed', { board: 'ashby', handle: 'Acme%20Labs' }],
      ['https://apply.workable.com/acme', null],
      ['https://www.greenhouse.io/product', null],
    ];
    for (const [text, ref] of boards) expect(boardIn(text), text).toEqual(ref);
  });

  it('takes the board a page names most: a post may link someone else’s', () => {
    expect(boardIn('<a href="https://jobs.lever.co/other">x</a> <a href="https://jobs.lever.co/acme/1">a</a> <a href="https://jobs.lever.co/Acme/2">b</a>')).toEqual({ board: 'lever', handle: 'acme' });
  });

  it('follows the site’s own careers links only', () => {
    const page = (html: string) => careersLinks({ url: 'https://www.acme.io/', html });
    expect(
      page(`
        <a href="/about">About</a> <a href="/careers">Careers</a> <a href="/careers/">Join us</a> <a href="https://jobs.acme.io/#open">Open roles</a>
        <a href="/blog/hiring-engineers">How we hire</a> <a href="https://www.linkedin.com/company/acme/jobs">Jobs</a> <a href="/">We're hiring</a>`),
    ).toEqual(['https://www.acme.io/careers', 'https://jobs.acme.io/']);
    expect(page('<div id="root"></div>')).toEqual([]);
  });
});

describe('reading a board', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (status: number, body: unknown) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string | URL) => {
      asked.push(String(url));
      return new Response(JSON.stringify(body), { status });
    });
    return asked;
  };

  it('reads Greenhouse', async () => {
    const asked = answers(200, { jobs: [
      { id: 1, title: 'Backend Engineer ', absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: { name: 'Bengaluru, India' }, first_published: '2026-12-01T00:00:00Z', company_name: 'Acme' },
      { id: 2, title: 'No link' },
    ] });
    expect(await readBoard({ board: 'greenhouse', handle: 'acme' })).toEqual([
      { key: '1', title: 'Backend Engineer', url: 'https://job-boards.greenhouse.io/acme/jobs/1', location: 'Bengaluru, India', place: 'Bengaluru, India', department: '', postedAt: new Date('2026-12-01T00:00:00Z'), company: 'Acme' },
    ]);
    expect(asked).toEqual(['https://boards-api.greenhouse.io/v1/boards/acme/jobs']);
  });

  it('reads Lever, whose country is apart from the city', async () => {
    answers(200, [{ id: 'a', text: 'SDE Intern', hostedUrl: 'https://jobs.lever.co/acme/a', country: 'IN', workplaceType: 'hybrid', createdAt: 1764547200000, categories: { location: 'Bengaluru', allLocations: ['Bengaluru', 'Pune'], department: 'Engineering', team: 'Backend' } }]);
    expect(await readBoard({ board: 'lever', handle: 'acme' })).toEqual([
      { key: 'a', title: 'SDE Intern', url: 'https://jobs.lever.co/acme/a', location: 'Bengaluru / Pune', place: 'Bengaluru / Pune / IN / hybrid', department: 'Engineering Backend', postedAt: new Date(1764547200000), company: null },
    ]);
  });

  it('reads Ashby, without jobs it doesn’t list', async () => {
    const asked = answers(200, { jobs: [
      {
        id: 'b', title: 'Full Stack Engineer', jobUrl: 'https://jobs.ashbyhq.com/acme/b', location: 'Remote', isRemote: true, isListed: true, department: 'Eng', team: 'Core', publishedAt: '2026-12-02T10:00:00Z',
        address: { postalAddress: { addressCountry: 'United States' } }, secondaryLocations: [{ location: 'Bengaluru', address: { postalAddress: { addressCountry: 'India' } } }],
      },
      { id: 'c', title: 'Draft', jobUrl: 'https://jobs.ashbyhq.com/acme/c', isListed: false },
    ] });
    expect(await readBoard({ board: 'ashby', handle: 'Acme%20Labs' })).toEqual([
      { key: 'b', title: 'Full Stack Engineer', url: 'https://jobs.ashbyhq.com/acme/b', location: 'Remote / Bengaluru', place: 'Remote / Bengaluru / United States / India', department: 'Eng Core', postedAt: new Date('2026-12-02T10:00:00Z'), company: null },
    ]);
    expect(asked).toEqual(['https://api.ashbyhq.com/posting-api/job-board/Acme%20Labs']);
  });

  it('says when the board is gone', async () => {
    answers(404, { error: 'Not found' });
    expect(await readBoard({ board: 'lever', handle: 'gone' })).toBeNull();
  });
});

describe('what you paste', () => {
  it('finds the links, however they’re separated', () => {
    expect(linksIn('zenskar.com, https://jobs.lever.co/cred\n\nSigNoz - https://signoz.io/careers.\nzenskar.com\njust a name\n')).toEqual({
      links: ['zenskar.com', 'https://jobs.lever.co/cred', 'https://signoz.io/careers'],
      unread: ['just a name'],
    });
  });

  it('tells readable boards, other boards and websites apart', () => {
    expect(watchFrom('https://jobs.lever.co/acme-labs/123')).toEqual({ name: 'Acme Labs', url: 'https://jobs.lever.co/acme-labs', domain: null, careersUrl: 'https://jobs.lever.co/acme-labs', board: 'lever', handle: 'acme-labs' });
    expect(watchFrom('https://apply.workable.com/acme')).toMatchObject({ name: 'Acme', board: null, careersUrl: 'https://apply.workable.com/acme' });
    expect(watchFrom('https://acme.recruitee.com')).toMatchObject({ name: 'Acme', board: null });
    expect(watchFrom('https://wellfound.com/company/acme/jobs')).toMatchObject({ name: 'Acme', board: null });
    expect(watchFrom('www.acme.io/careers')).toMatchObject({ name: 'Acme', domain: 'acme.io', careersUrl: null, board: null });
    expect(watchFrom('https://www.linkedin.com/company/acme')).not.toMatchObject({ domain: 'linkedin.com' });
    expect(boardPage({ board: 'ashby', handle: 'acme' })).toBe('https://jobs.ashbyhq.com/acme');
  });
});
