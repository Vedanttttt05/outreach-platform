/**
 * Editable keyword lists. Everything that decides "is this company relevant?" lives here
 * so tuning targeting never requires touching source/scoring logic.
 */

/**
 * Company-name fragments typical of small Indian IT / software / web agencies.
 * Matched case-insensitively anywhere in the name ("Acmeinfotech" matches "infotech").
 */
export const COMPANY_NAME_KEYWORDS: readonly string[] = [
  'infotech',
  'info tech',
  'digital solutions',
  'tech solutions',
  'web solutions',
  'web technologies',
  'software technologies',
  'software solutions',
  'softech',
  'softtech',
  'technolabs',
  'it solutions',
  'it services',
  'webtech',
  'systems pvt',
  'infosystems',
  'technologies pvt',
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const COMPANY_NAME_REGEX = new RegExp(COMPANY_NAME_KEYWORDS.map(escapeRegExp).join('|'), 'i');

export function matchesCompanyNameKeywords(name: string): boolean {
  return COMPANY_NAME_REGEX.test(name);
}
