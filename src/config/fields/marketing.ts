import { notFirstName, fitCheckFor, GENERAL_SOURCES, lineFor, PLACE_NAME_PATTERNS, TEACHING_NAME_PATTERNS } from './shared.js';
import { defineField, term, type Term } from './types.js';

// Marketing: digital, advertising, social media, PR and media agencies. Edit freely.

const STRONG: readonly Term[] = [
  term('SEO', /\bseo\b|\bsearch\s+engine\s+optimi[sz]ation\b/i),
  term('Performance marketing', /\bperformance\s+marketing\b|\bppc\b|\bpay[\s-]per[\s-]click\b|\bpaid\s+(?:ads|media|search|social)\b/i),
  term('Social media marketing', /\bsocial\s+media\s+(?:marketing|management|optimi[sz]ation|campaigns?)\b|\bsmm\b/i),
  term('Content marketing', /\bcontent\s+(?:marketing|strategy|creation|writing)\b|\bcopywriting\b/i),
  term('Influencer marketing', /\binfluencer\s+(?:marketing|campaigns?|outreach)\b/i),
  term('Email marketing', /\be-?mail\s+marketing\b/i),
  term('Public relations', /\bpublic\s+relations\b|\bmedia\s+relations\b|\bpr\s+(?:agency|firm|campaigns?)\b/i),
  term('Brand strategy', /\bbrand\s+(?:strategy|building|management|campaigns?|awareness)\b|\bbranding\b/i),
  term('Media planning', /\bmedia\s+(?:planning|buying)\b/i),
  term('Market research', /\bmarket\s+research\b|\bconsumer\s+insights?\b/i),
  term('Advertising', /\badvertising\b|\bad\s+campaigns?\b/i),
  term('Digital marketing', /\bdigital\s+marketing\b/i),
];

const RELATED: readonly Term[] = [
  term('Google Ads', /\bgoogle\s+ads\b|\badwords\b/i),
  term('Meta Ads', /\b(?:meta|facebook|instagram)\s+ads\b/i),
  term('Google Analytics', /\bgoogle\s+analytics\b|\bga4\b/i),
  term('HubSpot', /\bhubspot\b/i),
  term('Video production', /\bvideo\s+(?:production|marketing|editing)\b/i),
  term('Lead generation', /\blead\s+generation\b/i),
];

export const marketing = defineField({
  key: 'marketing',
  label: 'Marketing',
  companies: 'marketing companies',
  work: 'marketing work',
  experimental: false,
  defaults: { role: 'marketing', jobTitle: 'marketing executive', intro: 'a final-year BBA student' },
  sources: GENERAL_SOURCES,
  targeting: null,
  nameKeywords: [
    'marketing', 'advertis', 'ad agency', 'media solutions', 'mediaworks', 'media works', 'branding', 'brandcom',
    'communications', 'public relations', 'creative agency', 'seo ',
  ],
  notCompanyNames: [...PLACE_NAME_PATTERNS, ...TEACHING_NAME_PATTERNS, 'telecommunications', 'insurance', String.raw`network marketing`, String.raw`^(?:digital\s+|social\s+media\s+)?marketing(?:\s+(?:agency|company|services?))?$`],
  osm: { offices: ['advertising_agency', 'marketing', 'public_relations'], crafts: [] },
  overture: {
    categories: [
      'marketing_agency', 'advertising_agency', 'social_media_agency', 'internet_marketing_service', 'media_agency',
      'b2b_marketing_consultant', 'b2b_advertising_and_marketing_service', 'public_relations',
    ],
    officeCategories: [
      'professional_service', 'corporate_or_business_office', 'b2b_office_and_professional_service', 'b2b_service',
      'design_service', 'media_service',
    ],
  },
  geoapify: { categories: ['office.advertising_agency'], companyCategories: ['office.advertising_agency'] },
  foursquare: {
    queries: ['marketing agency', 'digital marketing', 'advertising agency', 'public relations'],
    categoryIds: {},
    relevant: /marketing|advertis|public relations|media agency/i,
  },
  scoring: {
    strong: STRONG,
    related: RELATED,
    weak: [],
    offTarget: [
      term('Printing', /\b(?:flex|offset|digital|screen)\s+printing\b|\bvisiting\s+cards?\b/i),
      term('Signage', /\bsign\s?boards?\b|\bsignage\b|\bhoardings?\b/i),
    ],
    redeeming: [],
    productBonus: false,
    labels: {
      backendTech: 'Marketing work',
      appDevelopment: 'Marketing tools and related work',
      marketingOnly: 'Printing or signage without marketing',
      aiBuildsSoftware: 'AI check: does marketing work',
      aiNotSoftwareCompany: 'AI check: not a marketing company',
    },
  },
  fitCheck: fitCheckFor({
    seeker: 'A student wants an internship or job in marketing',
    wants: 'companies that do marketing work',
    kinds: {
      marketing_agency: { label: 'marketing or advertising agency', means: 'digital marketing, advertising, SEO, social media, PR, branding or media buying for clients', good: true },
      consumer_brand: { label: 'consumer brand', means: 'sells its own consumer products or app and clearly runs its own campaigns, content or social media', good: true },
      media_company: { label: 'media or content company', means: 'publishes or produces content, events or video that brands advertise in', good: true },
      printing_signage: { label: 'printing or signage', means: 'prints flex, visiting cards or packaging, or makes sign boards' },
      software_company: { label: 'software company', means: 'mainly builds websites, apps or software' },
    },
    relevantWork: 'the text shows they plan, create or run marketing: campaigns, ads, SEO, social media, content, PR or brand work.',
  }),
  line: lineFor({
    student: 'a marketing student',
    company: 'a marketing company',
    verbs: ['runs', 'handles', 'creates', 'plans', 'manages', 'makes', 'does', 'publishes', 'organises'],
    examples: [
      'runs social media campaigns for ice cream parlours',
      'handles SEO and paid ads for driving schools',
      'plans outdoor ads for circus shows',
      'creates video ads for toy shops',
      'publishes a magazine for beekeepers',
    ],
    strong: STRONG,
    related: RELATED,
    tools: ['Google Ads', 'Meta Ads', 'Google Analytics', 'HubSpot'],
    topic: 'marketing',
    commonWords: ['campaigns', 'social', 'media', 'video', 'outdoor', 'paid'],
    topicWording: { 'Public relations': 'PR' },
  }),
  people: {
    notFirstName,
    leaders: ['"marketing manager"', '"creative director"', '"account director"'],
    roles: [
      ['CMO', /\bcmo\b|\bchief marketing\b/i],
      ['Head of Marketing', /\bhead of (?:marketing|digital|growth|content)\b/i],
      ['Marketing Manager', /\b(?:marketing|brand|digital|content|social media) manager\b/i],
      ['Account Manager', /\baccount (?:manager|director)\b/i],
    ],
  },
});
