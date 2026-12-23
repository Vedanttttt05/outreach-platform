import { notFirstName, fitCheckFor, GENERAL_SOURCES, lineFor, PLACE_NAME_PATTERNS } from './shared.js';
import { defineField, term, type Field, type Term } from './types.js';

/** A field you describe yourself on the Setup page. */
export interface CustomFieldInput {
  /** "architecture". */
  name: string;
  /** What these companies do, as their sites say it: "residential design", "urban planning". */
  siteWords: readonly string[];
  /** What they have in their names or map category: "architects", "design associates". */
  nameWords: readonly string[];
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "Urban planning" however the site spaces or hyphenates it. */
const phrase = (words: string) => new RegExp(`(?<![\\p{L}\\p{N}])${words.trim().split(/[\s-]+/).map(escapeRegExp).join('[\\s-]+')}(?![\\p{L}\\p{N}])`, 'iu');

export function customField({ name, siteWords, nameWords }: CustomFieldInput): Field {
  const field = name.trim() || 'your field';
  const strong: Term[] = siteWords.map((words) => term(words.trim(), phrase(words)));
  // Map categories are singular and underscored: "interior designers" -> interior_designer.
  const categoryPattern = nameWords.map((words) => escapeRegExp(words.trim().toLowerCase().replace(/s$/, '').replace(/[\s-]+/g, '_'))).join('|');
  return defineField({
    key: 'custom',
    label: field.charAt(0).toUpperCase() + field.slice(1),
    companies: `${field} companies`,
    work: `${field} work`,
    experimental: true,
    defaults: { role: field, jobTitle: '', intro: '' },
    sources: GENERAL_SOURCES,
    targeting: null,
    nameKeywords: nameWords.map((words) => words.trim()),
    notCompanyNames: PLACE_NAME_PATTERNS,
    osm: { offices: [], crafts: [] },
    overture: {
      categories: [],
      ...(categoryPattern ? { categoryPattern } : {}),
      officeCategories: [
        'corporate_or_business_office', 'professional_service', 'b2b_office_and_professional_service', 'b2b_service',
        'design_service', 'technical_service', 'manufacturer', 'media_service',
      ],
    },
    geoapify: { categories: ['office', 'building.commercial'], companyCategories: [] },
    foursquare: {
      queries: nameWords.slice(0, 4),
      categoryIds: {},
      relevant: new RegExp(nameWords.map((words) => escapeRegExp(words.trim().replace(/s$/i, ''))).join('|') || '(?!)', 'i'),
    },
    scoring: {
      strong,
      related: [],
      weak: [],
      offTarget: [],
      redeeming: [],
      productBonus: false,
      labels: {
        backendTech: `Mentions ${field} work`,
        aiBuildsSoftware: `AI check: does ${field} work`,
        aiNotSoftwareCompany: `AI check: not ${field}`,
      },
    },
    fitCheck: fitCheckFor({
      seeker: `Someone wants an internship or job in ${field}`,
      wants: `organisations that do ${field} work`,
      kinds: {
        in_field: { label: `does ${field} work`, means: `an organisation whose main work is ${field}${siteWords.length ? ` (${siteWords.join(', ')})` : ''}`, good: true },
        shop_or_dealer: { label: 'shop or dealer', means: 'a retail shop, dealer or repair counter' },
      },
      relevantWork: `the text shows they do ${field} work themselves.`,
    }),
    line: lineFor({
      student: `someone in ${field}`,
      company: `an organisation that does ${field} work`,
      verbs: ['does', 'runs', 'makes', 'designs', 'handles', 'builds', 'creates', 'manages', 'provides', 'develops', 'plans', 'offers'],
      examples: [
        'designs weekend homes for families in the hills',
        'runs physiotherapy clinics for athletes',
        'plans school trips for teachers',
        'makes furniture for hotels',
      ],
      strong,
      related: [],
      tools: [],
      topic: field,
    }),
    people: { notFirstName, leaders: ['director', 'manager', 'partner'], roles: [] },
  });
}
