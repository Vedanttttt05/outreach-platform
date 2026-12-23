import { TARGETING_RULES } from '../config/keywords.js';
import { PRODUCT_SIGNS, WEAK_AGENCY_SIGNS } from '../config/product.js';
import type { CompanySource, CompanyType } from '../generated/prisma/enums.js';
import { activeField, isBigCompany } from './activeProfile.js';
import { parseStoredOpenings } from './openings.js';
import { looksLikeProduct, type ProductSignals } from './productSignals.js';
import { ruleOf, scoreItem, type ScoreItem } from './scorer.js';

// What a company is: one selling its own product, an agency, another line of business, or one too big to
// answer a cold email. Emails go out by type first and score second, so an agency never passes a product
// company. Only in fields that say how to tell (Field.targeting, config/fields/); in the others there are no types.

/** Best first, as the database sorts them. */
export const COMPANY_TYPES: readonly CompanyType[] = ['PRODUCT', 'UNCLEAR', 'OTHER', 'AGENCY', 'LARGE'];

/** What is stored about a company that its type and the points for it come from. */
export interface TypeFacts {
  domain: string | null;
  source: CompanySource;
  productCompany: boolean;
  productName: string | null;
  typeByYou: CompanyType | null;
  hiring: boolean | null;
  /** Company.openings. */
  openings: unknown;
}

/** What its site showed, and what the AI check called it. */
export interface TypeEvidence {
  signals: ProductSignals | null;
  kind: string | null;
}

const strongAgencySigns = (signals: ProductSignals) => signals.agency.filter((sign) => !WEAK_AGENCY_SIGNS.has(sign)).length;

/**
 * A company's type, or null in a field without types. Your own answer counts most, except that a large company
 * stays one. The AI check alone never makes an agency: the site has to show it too, and until the site has been
 * read for signs the type is unclear.
 */
export function companyTypeOf(company: TypeFacts, { signals, kind }: TypeEvidence): CompanyType | null {
  const { targeting } = activeField();
  if (!targeting) return null;
  if (isBigCompany(company.domain)) return 'LARGE';
  if (company.typeByYou) return company.typeByYou;
  if (company.productCompany || company.productName) return 'PRODUCT';
  if (!signals) return 'UNCLEAR';
  const agencySigns = strongAgencySigns(signals);
  if (agencySigns >= targeting.agencySigns && agencySigns > signals.product.length) return 'AGENCY';
  if (kind !== null && targeting.agencyKinds.includes(kind) && agencySigns > 0 && !looksLikeProduct(signals)) return 'AGENCY';
  if (kind !== null && targeting.otherKinds.includes(kind)) return 'OTHER';
  return 'UNCLEAR';
}

const isTypeItem = (item: ScoreItem) => (TARGETING_RULES as readonly (string | undefined)[]).includes(ruleOf(item));

/** The breakdown without the penalty for working for clients, which can come from the AI check's answer. */
export const withoutClientWork = (breakdown: readonly ScoreItem[]): ScoreItem[] => breakdown.filter((item) => ruleOf(item) !== 'clientWork');

/**
 * The breakdown with the field's own points: off for working for clients; on for hiring now, for an opening
 * for you and for investors. In a field without types it has none of them.
 */
export function withTypeItems(breakdown: readonly ScoreItem[], type: CompanyType | null, company: TypeFacts, signals: ProductSignals | null): ScoreItem[] {
  const rest = breakdown.filter((item) => !isTypeItem(item));
  if (!activeField().targeting) return rest;
  const openings = parseStoredOpenings(company.openings);
  if (type === 'AGENCY') rest.push(scoreItem('clientWork', company.typeByYou === 'AGENCY' ? 'you said so' : signals?.agency.join(', ')));
  if (company.hiring === true || openings.length > 0) rest.push(scoreItem('hiringNow'));
  if (openings.length > 0) rest.push(scoreItem('matchingOpening', [...new Set(openings.map((opening) => opening.title))].slice(0, 3).join(', ')));
  if (company.source === 'YC') rest.push(scoreItem('funded', 'Y Combinator'));
  else if (signals?.product.includes(PRODUCT_SIGNS.funding)) rest.push(scoreItem('funded', 'its site names them'));
  return rest;
}

/** Where a type comes in the order. One not worked out yet counts as unclear. */
export const typeRank = (type: CompanyType | null | undefined): number => COMPANY_TYPES.indexOf(type ?? 'UNCLEAR');
