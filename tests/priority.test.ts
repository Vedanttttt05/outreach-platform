import { describe, expect, it } from 'vitest';
import { compareContacts, rankByCompany, type RankedLead } from '../src/services/priority.js';

const company = (score: number, extra: Partial<NonNullable<RankedLead['company']>> = {}) => ({
  score,
  hiring: null,
  productCompany: false,
  productName: null,
  ...extra,
});

const lead = (id: number, companyId: number | null, confidence: RankedLead['confidence'], c: RankedLead['company'], emailSource: RankedLead['emailSource'] = 'SCRAPED_SITE'): RankedLead => ({
  id,
  companyId,
  confidence,
  emailSource,
  company: c,
});

describe('compareContacts', () => {
  it('puts named people first, then HR, then generic, and guessed addresses last', () => {
    const c = company(7);
    const contacts = [
      lead(1, 1, 'LOW', c, 'PATTERN_GUESS'),
      lead(2, 1, 'LOW', c),
      lead(3, 1, 'MEDIUM', c),
      lead(4, 1, 'HIGH', c),
    ];
    expect([...contacts].sort(compareContacts).map((l) => l.id)).toEqual([4, 3, 2, 1]);
  });
});

describe('rankByCompany', () => {
  it('keeps one entry per company with its best contact, and the others to switch to', () => {
    const c = company(8);
    const [group] = rankByCompany([lead(1, 5, 'LOW', c), lead(2, 5, 'MEDIUM', c)]);
    expect(group!.best.id).toBe(2);
    expect(group!.others.map((l) => l.id)).toEqual([1]);
  });

  it('orders companies by score, then hiring now, then own product, then the best contact', () => {
    const groups = rankByCompany([
      lead(1, 1, 'HIGH', company(6)),
      lead(2, 2, 'LOW', company(9)),
      lead(3, 3, 'LOW', company(7)),
      lead(4, 4, 'LOW', company(7, { hiring: true })),
      lead(5, 5, 'LOW', company(7, { productName: 'Khatabook' })),
      lead(6, 6, 'HIGH', company(7)),
      lead(7, 7, 'LOW', company(7, { productCompany: true, hiring: true })),
    ]);
    // Score 9 first; at 7: hiring (YC product before plain), then product, then the named contact, then generic.
    expect(groups.map((g) => g.best.id)).toEqual([2, 7, 4, 5, 6, 3, 1]);
  });

  it('treats contacts without a company as their own entries', () => {
    expect(rankByCompany([lead(1, null, 'LOW', null), lead(2, null, 'HIGH', null)])).toHaveLength(2);
  });
});
