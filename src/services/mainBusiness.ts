import { ABOUT_IT_AFTER, IS_A, ITSELF, LIST_AFTER, OF_ITSELF, OTHERS_AFTER, SOMETHING_ELSE_BEFORE } from '../config/mainBusiness.js';
import { shortCompanyName } from '../utils/normalize.js';

/** What a company says about itself. */
export interface OwnWords {
  name?: string | null;
  description: string | null;
  homepageText: string | null;
}

/** Words a claim may have before the topic: "Acme is India's most trusted digital fintech platform". */
const MAX_WORDS_BEFORE = 9;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const oneLine = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The company's name as sites write it: "Acme Labs", "Acme-Labs". */
const namePattern = (name: string | null | undefined): string | null => {
  const words = name ? (shortCompanyName(name).match(/[\p{L}\p{N}]+/gu) ?? []) : [];
  return words.length > 0 ? words.map(escapeRegex).join('[^\\p{L}\\p{N}]*') : null;
};

/** The words before and after the topic say that it's what the company is or makes. */
const isClaim = (before: string, after: string): boolean =>
  before.split(' ').filter(Boolean).length <= MAX_WORDS_BEFORE &&
  !SOMETHING_ELSE_BEFORE.test(before.replace(OF_ITSELF, '').replace(/^(?:as|at|with) /i, '')) &&
  !/\bof\b/i.test(before.replace(OF_ITSELF, '')) &&
  !LIST_AFTER.test(after) &&
  !ABOUT_IT_AFTER.test(after) &&
  (!OTHERS_AFTER.test(after) || /\bone of\b/i.test(before));

/**
 * Whether this topic is clearly the company's main business: the first thing its description says it is or makes ("Fintech
 * platform for small shops"), or what it calls itself ("We are a fintech startup"). A topic that's only mentioned isn't.
 */
export function isMainBusiness(topic: string, company: OwnWords): boolean {
  const words = escapeRegex(topic.trim()).replace(/[\s-]+/g, '[\\s-]+');
  const pattern = (flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${words}s?(?![\\p{L}\\p{N}])`, flags);
  const description = oneLine(company.description);
  const homepage = oneLine(company.homepageText);
  if (!pattern('iu').test(description) && !pattern('iu').test(homepage)) return false;

  const name = namePattern(company.name);
  const sentences = description.split(/(?<=[.!?])\s+|\s*\n\s*/).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));

  // The first sentence, without the name in front of it: "Acme - Fintech platform", "Acme is a fintech platform".
  const first = (sentences[0] ?? '').replace(name ? new RegExp(`^(?:welcome to )?${name}\\s*(?:[|:–—-]+\\s*)?`, 'iu') : /^$/, '');
  const inFirst = first.match(pattern('iu'));
  if (inFirst && isClaim(first.slice(0, inFirst.index), first.slice(inFirst.index! + inFirst[0].length))) return true;

  // The last sentence is just the topic: how sources add a company's industry ("Indian payments company. fintech"). Not one of
  // many ("software; fintech; retail"), and not the end of a list in short sentences ("Invoicing. Websites. SEO.").
  const industries = (sentences.at(-1) ?? '').replace(/[.\s]+$/, '').split(/\s*;\s*/);
  const saysMore = (sentences.at(-2) ?? '').split(' ').length >= 3;
  if (saysMore && industries.length <= 2 && industries.some((industry) => new RegExp(`^${words}$`, 'iu').test(industry))) return true;

  // "We are a fintech startup", "Acme is an Indian fintech company". On a homepage only by its name: "we" is also what its clients
  // call themselves there, and what one page says for each service ("We are a full-service video production company").
  const claimed = (text: string, subject: string) =>
    [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${subject}) ?${IS_A}`, 'giu'))].some((claim) => {
      const sentence = text.slice(claim.index, claim.index + 200).split(/[.!?](?:\s|$)/)[0]!;
      const said = sentence.slice(claim[0].length - (/\bone of$/i.test(claim[0]) ? 'one of'.length : 0)).trimStart();
      const match = said.match(pattern('iu'));
      return match !== null && isClaim(said.slice(0, match.index), said.slice(match.index! + match[0].length));
    });
  return claimed(description, name ? `${name}|${ITSELF}` : ITSELF) || (name !== null && claimed(homepage, name));
}
