import { MAX_WORK_WORDS } from '../personalization.js';
import type { FieldSpec, Term } from './types.js';

/**
 * Names of places and shops that map data sometimes tags as companies ("Rajiv Gandhi Infotech Park",
 * "A Wing, Technocity", "Turbhe MTNL Telephone Exchange"). Matched as whole words, case-insensitively.
 */
export const PLACE_NAME_PATTERNS: readonly string[] = [
  String.raw`(?:it|infotech|info tech|tech|technology|software|knowledge|business)\s*park`,
  String.raw`(?:tech|techno|info|cyber|it)\s*city`,
  String.raw`(?:[a-z]|[ivx]+)[\s-]+wing`,
  String.raw`twin towers?`,
  'sez', 'campus', 'swimming pool', 'parking', String.raw`bus (?:stop|stand|depot)`, 'canteen', 'hostel',
  String.raw`gate\s*(?:no\.?\s*)?\d+`,
  'store', 'showroom', 'telephone exchange',
  String.raw`(?:service|relationship) cent(?:er|re)`, 'customer care', String.raw`(?:internet|cyber) cafe`,
];

/** Course sellers, which every field has. */
export const TEACHING_NAME_PATTERNS: readonly string[] = ['institute', 'academy', 'classes', 'coaching', 'school', 'college'];

/** Sources that aren't about software: open maps, place directories and lists you import. */
export const GENERAL_SOURCES: readonly string[] = ['overpass', 'overture', 'geoapify', 'foursquare', 'mca', 'list'];

/** Kinds of company every field turns down, and what the model is told about them. */
const NEVER = {
  training_institute: 'sells courses, training, certifications or coaching',
  staffing_recruitment: 'recruitment, staffing or manpower services',
  other: 'any other business',
  unclear: "the text doesn't say what they do",
};
const NEVER_LABELS = {
  training_institute: 'training institute or course seller',
  staffing_recruitment: 'staffing or recruitment agency',
  other: 'a different line of business',
  unclear: 'unclear from the website',
};

interface Kind {
  /** How it reads in the UI. */
  label: string;
  /** What the model is told it means. */
  means: string;
  good?: boolean;
}

/** The AI check of a field without product companies: its kinds, and a prompt around them. */
export function fitCheckFor({ seeker, wants, kinds, relevantWork }: {
  /** "A student wants a marketing internship or job". */
  seeker: string;
  /** "companies that do marketing work". */
  wants: string;
  kinds: Readonly<Record<string, Kind>>;
  /** When relevantWork is true: "the text shows they plan or run marketing...". */
  relevantWork: string;
}): FieldSpec['fitCheck'] {
  const lines = [...Object.entries(kinds).map(([key, kind]) => [key, kind.means]), ...Object.entries(NEVER)];
  return {
    kinds: { ...Object.fromEntries(Object.entries(kinds).map(([key, kind]) => [key, kind.label])), ...NEVER_LABELS },
    good: Object.entries(kinds).flatMap(([key, kind]) => (kind.good ? [key] : [])),
    products: null,
    workKey: 'relevantWork',
    prompt: `You classify companies from their website text. ${seeker} and only wants ${wants}.
Reply with JSON only: {"kind": "...", "product": "", "relevantWork": true or false, "reason": "..."}

kind is exactly one of:
${lines.map(([key, means]) => `- "${key}": ${means}`).join('\n')}

product is always "".
relevantWork is true only if ${relevantWork}
reason: at most 20 words, based only on the text.`,
  };
}

const lowerFirst = (label: string) => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);

/** The opening-line rules of a field: what the company does, said the way a person would. */
export function lineFor({ student, company, verbs, examples, strong, related, tools, topic, topicWording = {} }: {
  /** "a marketing student". */
  student: string;
  /** "a marketing agency". */
  company: string;
  verbs: readonly string[];
  examples: readonly string[];
  strong: readonly Term[];
  related: readonly Term[];
  /** Labels of software you can say you work with ("Figma"); the rest are kinds of work. */
  tools: readonly string[];
  /** When nothing specific was found: "marketing". */
  topic: string;
  topicWording?: Readonly<Record<string, string>>;
}): FieldSpec['line'] {
  const labels = [...strong, ...related].map((t) => t.label);
  const work = labels.filter((label) => !tools.includes(label));
  const verbList = `${verbs.slice(0, 5).join(', ')} or helps`;
  return {
    verbs: [...verbs, 'helps', 'works on'],
    verbHint: verbList,
    examples,
    prompt: `You help ${student} write a short, plain email to ${company}.
From the facts given, say what the company does, as the end of the sentence "I saw that <company> ...".
Reply with that phrase only: start with the verb, and don't repeat "I saw that" or the company name.
Good answers for other companies (never copy them):
${examples.join('\n')}
Rules:
- Start with ${verbList}. Use helps only as "helps <customers> <do something>".
- 4 to ${MAX_WORK_WORDS} words about one thing: the main work, and who it is for if the text says so.
- Name only things the text says. No numbers, awards or years.
- Words you would use in conversation. Never use: solutions, services, various, range, including, such as, utilize, leverage, high-quality, innovative, cutting-edge, tailored, seamless, global, expertise, comprehensive, end-to-end.
- No "you", "your", "we", "our", "their" or "I".`,
    fallbackWork: 'does {{topServiceOrTech}} work',
    fallbackTopic: topic,
    topicPriority: work,
    topicWording: { ...Object.fromEntries(work.map((label) => [label, lowerFirst(label)])), ...topicWording },
    serviceWording: {},
    unspecific: work,
  };
}
