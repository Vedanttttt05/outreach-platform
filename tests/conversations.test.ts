import { describe, expect, it } from 'vitest';
import { compareConversations, nextIsDue, overdue, yourTurn } from '../src/services/conversations.js';
import { answeredLead, buildLeadIndex } from '../src/services/inbox.js';

const at = (iso: string) => new Date(iso);
const talk = (extra: Partial<Parameters<typeof yourTurn>[0]> = {}) => ({ stage: 'replied', repliedAt: at('2026-12-20T10:00:00Z'), answeredAt: null, nextAt: null, ...extra });

describe('whose turn it is', () => {
  it('is yours until you write back, and again when they do', () => {
    expect(yourTurn(talk())).toBe(true);
    expect(yourTurn(talk({ answeredAt: at('2026-12-20T12:00:00Z') }))).toBe(false);
    expect(yourTurn(talk({ answeredAt: at('2026-12-19T12:00:00Z') }))).toBe(true);
    expect(yourTurn(talk({ stage: 'closed' }))).toBe(false);
  });

  it('is overdue after two days', () => {
    expect(overdue(talk(), at('2026-12-22T09:00:00Z'))).toBe(false);
    expect(overdue(talk(), at('2026-12-22T11:00:00Z'))).toBe(true);
    expect(overdue(talk({ answeredAt: at('2026-12-21T00:00:00Z') }), at('2027-01-01T00:00:00Z'))).toBe(false);
  });
});

it('reminds on the day itself in your time zone, not before', () => {
  const interview = talk({ stage: 'interview', nextAt: at('2026-12-23T19:00:00Z') }); // 24 Dec, 00:30 in Kolkata
  expect(nextIsDue(interview, at('2026-12-23T17:00:00Z'), 'Asia/Kolkata')).toBe(false);
  expect(nextIsDue(interview, at('2026-12-23T18:45:00Z'), 'Asia/Kolkata')).toBe(true);
  expect(nextIsDue({ ...interview, stage: 'closed' }, at('2026-12-25T00:00:00Z'), 'Asia/Kolkata')).toBe(false);
});

it('lists the longest-waiting first, then dates, then the rest, closed ones last', () => {
  const answered = at('2026-12-31T00:00:00Z');
  const list = [
    { id: 'closed', ...talk({ stage: 'closed' }) },
    { id: 'answered', ...talk({ answeredAt: answered }) },
    { id: 'dated', ...talk({ answeredAt: answered, nextAt: at('2027-01-02T00:00:00Z') }) },
    { id: 'new', ...talk({ repliedAt: at('2026-12-22T00:00:00Z') }) },
    { id: 'old', ...talk({ repliedAt: at('2026-12-10T00:00:00Z') }) },
  ];
  expect(list.sort(compareConversations).map((c) => c.id)).toEqual(['old', 'new', 'dated', 'answered', 'closed']);
});

describe('answeredLead', () => {
  const index = buildLeadIndex([
    { id: 1, email: 'hr@acme.in', messageIds: ['<first-1@gmail.com>'] },
    { id: 2, email: 'priya.patel@gmail.com', messageIds: ['<first-2@gmail.com>'] },
  ]);

  it('finds the company by thread, address or a colleague there', () => {
    expect(answeredLead({ to: ['someone@else.com'], thread: ['<first-1@gmail.com>'] }, index)).toBe(1);
    expect(answeredLead({ to: ['Priya.Patel@gmail.com'], thread: [] }, index)).toBe(2);
    expect(answeredLead({ to: ['cto@acme.in'], thread: [] }, index)).toBe(1);
  });

  it('ignores your other mail, including to other Gmail addresses', () => {
    expect(answeredLead({ to: ['friend@gmail.com', 'x@other.in'], thread: ['<x@y>'] }, index)).toBeNull();
  });
});
