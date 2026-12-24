/**
 * When a topic of one of your work samples ("fintech", "packaging design") is clearly what a company does, in its own words
 * (services/mainBusiness.ts), in every field. Only then an email says "which is close to your fintech work". Edit freely.
 *
 * "Acme is a fintech platform" says so. "Trusted by fintech, healthcare and retail companies", "software for fintech startups"
 * and "web design, app development, SEO" don't: those are customers, or one thing in a list.
 */

/**
 * Between the start of the sentence and the topic, any of these means that the topic belongs to somebody else, or that it's one
 * thing among others: "helps fintech startups", "Trusted by fintech", "SaaS, fintech and retail".
 */
export const SOMETHING_ELSE_BEFORE =
  /[,;:&/|+•·()—]|\s[–-]\s|(?<![\w-])(?:and|or|for|to|in|into|on|with|by|across|from|at|like|including|such|than|not|no|help(?:s|ing|ed)?|enabl\w+|empower\w*|serv(?:e|es|ing|ed)|support(?:s|ing|ed)?|power(?:s|ing|ed)?|connect(?:s|ing|ed)?|transform(?:s|ing|ed)?|accelerat\w+|scal(?:e|es|ing)|grow(?:s|ing)?|join\w*|former\w*|your|their|clients?|customers?|industr(?:y|ies)|sectors?|verticals?|looking|need|hire|find|learn|why|what|how|when|where|which|that|who|if)\b/i;
/** "of" is fine in these: "one of the leading fintech startups", "a provider of fintech software". */
export const OF_ITSELF = /\b(?:one|part|providers?|developers?|makers?|creators?|producers?|team|home) of\b/gi;

/** What may follow a comma without starting a list: "a cybersecurity company, offering ...". */
const GOES_ON = 'offering|providing|delivering|helping|building|built|based|founded|established|headquartered|speciali[sz]\\w+|focus\\w+|serving|trusted|that|which|who|where|with|for|in|from|we|our|it';
/** Right after the topic, or after what kind of company it makes it: one thing in a list ("fintech and retail", "SEO company, web design"). */
export const LIST_AFTER = new RegExp(`^(?:[\\s-]+(?!(?:for|in|with|that|which|to|by|from|at|on)\\b)[\\w-]+){0,2}\\s*(?:[,;&/|+•·]|\\b(?:and|or)\\b)(?!\\s*(?:${GOES_ON})\\b)`, 'i');
/** The sentence is about the topic itself ("SEO is crucial for every business"), or about a property ("SEO-friendly websites"). */
export const ABOUT_IT_AFTER = /^(?:\s+(?:is|are|was|were|has|have|can|will|means|helps|drives|to)\b|-(?:friendly|ready|optimi[sz]ed|compliant|compatible|enabled|like)\b)/i;
/** Within the next words: it's about others in that business, or the business as a whole ("fintech companies", "the fintech industry"). */
export const OTHERS_AFTER =
  /^(?:[\s-]+[\w-]+)?[\s-]+(?:companies|start-?ups|firms|businesses|brands|players|clients?|customers?|teams|founders|enterprises|institutions|banks|lenders|organi[sz]ations|leaders?|professionals|developers|users|people|industry|industries|sectors?|space|domain|world|ecosystem|landscape|market|trends?|news|jobs?|events?)\b/i;

/** What a site calls itself before "is a ...". */
export const ITSELF = 'we|our company|the company';
/** "is a", "are India's first", "is one of the". */
export const IS_A = "(?:is|are|was|['’](?:re|s)) (?:an?|the|one of|[\\p{L}]+['’]s)\\b";
