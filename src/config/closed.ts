/**
 * How a company's own website says that it has shut down (services/closedCompany.ts), in every field. Edit freely.
 *
 * "Closed" and "shut down" are said about much else: applications, Sundays, servers, a branch, somebody else's product. So
 * the sentence has to be about the company itself, the verb has to end the company and not something it has, and nothing may
 * say that it's only for a while.
 */

/** The company ends. */
export const ENDS =
  /\b(?:shut(?:ting)?[ -]?down|clos(?:e|ed|ing) down|w(?:ind|inding|ound) (?:down|up)|(?:clos(?:e|ed|ing)|shut(?:ting)?) (?:(?:its|our|the) doors|permanently|for good|forever)|permanently (?:clos(?:ed|ing)|shut(?:ting)?)(?: down)?|ceas(?:e|ed|ing) (?:(?:all|its|our|business|commercial|trading) )*(?:operations?|trading|business|activit(?:y|ies)|to (?:operate|trade|exist))|no longer (?:in (?:active )?(?:business|operation|service|existence)|operating|operational|trading|active|functioning|available)|out of business|(?:in|into) (?:voluntary )?(?:liquidation|administration)|bankrupt|defunct|dissolved|liquidated|discontinued|sunset(?:ted|ting)?)\b/i;
/** It says so with the company's name before it only: "we have closed" goes on with "our Series A" or "applications". */
export const CLOSED = /\bclosed\b/i;
/** What somebody decides to do: "we made the hard decision to close Acme". */
export const TO_END = /\bto (?:permanently )?(?:(?:shut|close|wind) down|wind up|close|discontinue|sunset|cease (?:all )?(?:operations|trading))\b/i;
export const DECIDED = /\b(?:decided|decision|chosen|choice|forced|had|have|going|planning|about|time)\b[^.!?]{0,30}$/i;
/** "We are sad to announce the closure of Acme." Only of the company by its name, or of "our business": closing companies is what some do for a living. */
export const THE_END_OF = /\b(?:closure|closing|shut ?down|winding[ -](?:up|down)|liquidation|discontinuation) of\b/i;
/** "Our journey came to an end in 2023." */
export const JOURNEY_ENDED = /\b(?:journey|story) (?:has |have )?(?:now |sadly )?(?:(?:c[ao]me|coming) to (?:an end|a close)|ended|is over)\b/i;

/** What a company calls itself after "our" or "this": "this service has been discontinued". */
export const OWN_NOUNS = 'company|start-?up|business|firm|agency|studio|platform|service|web ?site|site|domain|app|store|shop|practice|organi[sz]ation';
/** After "the", only what can't be a part of somebody else's work ("when the app is shut down"). */
export const THE_NOUNS = 'company|start-?up|business|firm|agency|studio|organi[sz]ation';

/** What may stand between the company and the verb: "Acme has now officially shut down". Never "not" or "never". */
export const BETWEEN =
  'has|have|had|is|are|was|were|will|be|being|been|now|officially|sadly|unfortunately|regretfully|formally|since|recently|finally|also|already|permanently|completely|gone|going|went';

/** Right before it, in the same sentence: it hasn't happened ("even when your computer is shut down", "if we close down"). */
export const ONLY_SUPPOSED = /\b(?:if|unless|when|whenever|should|once|before|while|whether|until|imagine|in case|never|not)\b[^.!?]{0,40}$/i;

/** Around it: closed for a while. */
export const ONLY_FOR_NOW =
  /\b(?:temporar\w*|re-?open\w*|maintenance|renovat\w*|holidays?|vacation|festival|diwali|christmas|new year|eid|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|lockdown|weather|back soon|for (?:the|a few|\d+) (?:day|night|week|weekend|season|hour|month)s?)\b/i;
/** Straight after it: "closed down until Monday". Further on it's about something else ("your data stays until May"). */
export const UNTIL = /^\W*(?:\w+\W+){0,2}(?:until|till)\b/i;
