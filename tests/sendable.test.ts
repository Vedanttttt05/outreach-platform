import { describe, expect, it } from 'vitest';
import { compareCandidates, linkedinReason } from '../src/services/linkedinToday.js';
import { holdFor } from '../src/services/outreach.js';
import type { RankedLead } from '../src/services/priority.js';
import { groupBySendability } from '../src/services/review.js';

const lead = (id: number, companyId: number, mailboxCheck: string | null, extra: { score?: number; confidence?: RankedLead['confidence']; pickedAt?: Date } = {}): RankedLead => ({
  id,
  companyId,
  confidence: extra.confidence ?? 'HIGH',
  emailSource: 'SCRAPED_SITE',
  mailboxCheck,
  company: { score: extra.score ?? 7, hiring: null, productCompany: false, productName: null, pickedAt: extra.pickedAt ?? null },
});

describe('holdFor', () => {
  const free = { inTouch: false, confirmedOnly: true };

  it('says why an email would not go out', () => {
    expect(holdFor(lead(1, 1, 'valid'), free)).toBeNull();
    expect(holdFor(lead(1, 1, 'catch_all'), free)).toBe('unconfirmed');
    expect(holdFor(lead(1, 1, 'unknown'), free)).toBe('unconfirmed');
    expect(holdFor(lead(1, 1, null), free)).toBe('unchecked');
    expect(holdFor(lead(1, 1, 'invalid'), free)).toBe('gone');
    expect(holdFor(lead(1, 1, 'valid'), { ...free, inTouch: true })).toBe('in_touch');
    expect(holdFor(lead(1, 1, 'valid'), { ...free, sameDomain: true })).toBe('same_domain');
    // Whatever its mailbox: nobody there is emailed.
    expect(holdFor(lead(1, 1, 'unknown'), { ...free, sameDomain: true })).toBe('same_domain');
  });

  it('follows the same exceptions as sending: your own companies, and SEND_UNCONFIRMED', () => {
    expect(holdFor(lead(1, 1, 'unknown', { pickedAt: new Date() }), free)).toBeNull();
    expect(holdFor(lead(1, 1, 'unknown'), { ...free, confirmedOnly: false })).toBeNull();
    expect(holdFor(lead(1, 1, 'invalid'), { ...free, confirmedOnly: false })).toBe('gone');
  });
});

describe('groupBySendability', () => {
  it('puts companies that can be emailed first, then the best score', () => {
    const { groups } = groupBySendability([lead(1, 1, 'unknown', { score: 9 }), lead(2, 2, 'valid', { score: 5 }), lead(3, 3, 'valid', { score: 6 }), lead(4, 4, 'valid', { score: 8 })], new Set([4]), true);
    expect(groups.map((g) => [g.best.id, g.hold])).toEqual([[3, null], [2, null], [1, 'unconfirmed'], [4, 'in_touch']]);
  });

  it('puts a company that waits for another one with its email domain with those that cannot, whatever its score', () => {
    const { groups, holds } = groupBySendability([lead(1, 1, 'valid', { score: 9 }), lead(2, 1, 'valid'), lead(3, 2, 'valid', { score: 5 })], new Set(), true, 'everyone', new Set([1]));
    expect(groups.map((g) => [g.best.id, g.hold])).toEqual([[3, null], [1, 'same_domain']]);
    expect(holds.get(2)).toBe('same_domain');
  });

  it('picks the contact who can be emailed over a better one who cannot', () => {
    const { groups, holds } = groupBySendability([lead(1, 1, 'unknown'), lead(2, 1, 'valid', { confidence: 'MEDIUM' })], new Set(), true);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.best.id).toBe(2);
    expect(groups[0]!.others.map((l) => l.id)).toEqual([1]);
    expect(holds.get(1)).toBe('unconfirmed');
  });
});

describe('the daily LinkedIn list', () => {
  it('says why email cannot reach them', () => {
    expect(linkedinReason([{ status: 'BOUNCED', confidence: 'HIGH' }, { status: 'NEW', confidence: 'HIGH' }])).toBe('bounced');
    expect(linkedinReason([{ status: 'READY', confidence: 'HIGH' }])).toBe('approved');
    expect(linkedinReason([{ status: 'NEW', confidence: 'MEDIUM' }])).toBe('unconfirmed');
    expect(linkedinReason([{ status: 'NEW', confidence: 'LOW' }])).toBe('shared');
    expect(linkedinReason([])).toBe('no_email');
  });

  it('starts with the ones you already chose, then the best with someone to write to', () => {
    const c = (id: number, score: number, reason: ReturnType<typeof linkedinReason>, hasPeople = false) => ({ id, score, reason, hasPeople, hiring: null, linkedinUrl: null });
    const list = [c(1, 9, 'unconfirmed'), c(2, 9, 'shared', true), c(3, 5, 'approved'), c(4, 5, 'bounced'), c(5, 6, 'no_email')];
    expect(list.sort(compareCandidates).map((x) => x.id)).toEqual([4, 3, 2, 1, 5]);
  });
});
