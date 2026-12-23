import { notFirstName, fitCheckFor, GENERAL_SOURCES, lineFor, PLACE_NAME_PATTERNS, TEACHING_NAME_PATTERNS } from './shared.js';
import { defineField, term, type Term } from './types.js';

// Design: graphic, brand, UI/UX, product and motion design. Interior and fashion design have different
// employers: use a custom field for those. Edit freely.

const STRONG: readonly Term[] = [
  term('UI/UX design', /\bui\s*(?:\/|&|and)\s*ux\b|\bux\s+(?:design|research)\b|\buser\s+(?:experience|interface)\s+design\b/i),
  term('Packaging design', /\bpackag(?:e|ing)\s+design\b/i),
  term('Motion graphics', /\bmotion\s+(?:graphics?|design)\b|\b(?:2d|3d)\s+animation\b|\banimation\s+studio\b/i),
  term('Illustration', /\billustrations?\b/i),
  term('Logo design', /\blogo\s+design\b/i),
  term('Brand identity', /\bbrand\s+(?:identity|design)\b|\bvisual\s+identity\b|\bbranding\b/i),
  term('Product design', /\bproduct\s+design\b|\bindustrial\s+design\b/i),
  term('Web design', /\bweb(?:site)?\s+design\b/i),
  term('Graphic design', /\bgraphics?\s+design(?:ing|ers?)?\b/i),
];

const RELATED: readonly Term[] = [
  term('Figma', /\bfigma\b/i),
  term('Photoshop', /\bphotoshop\b/i),
  term('After Effects', /\bafter\s+effects\b/i),
  term('Webflow', /\bwebflow\b/i),
  term('Print design', /\bbrochures?\b|\bprint\s+design\b|\bcatalogue\s+design\b/i),
  term('Social media creatives', /\bsocial\s+media\s+(?:creatives?|posts?|design)\b/i),
  term('Video editing', /\bvideo\s+(?:editing|production)\b/i),
];

export const design = defineField({
  key: 'design',
  label: 'Design (graphic, UI/UX, brand)',
  companies: 'design studios and agencies',
  work: 'design work',
  experimental: true,
  defaults: { role: 'graphic design', jobTitle: 'graphic designer', intro: 'a final-year design student' },
  sources: GENERAL_SOURCES,
  targeting: null,
  nameKeywords: [
    'design studio', 'designs studio', 'design agency', 'design co', 'creative studio', 'creative agency', 'graphics',
    'graphic design', 'branding', 'animation', 'ui ux', 'visual communication',
  ],
  notCompanyNames: [
    ...PLACE_NAME_PATTERNS, ...TEACHING_NAME_PATTERNS,
    'interiors?', 'boutique', 'tailors?', 'jewell?ers', 'xerox', 'tiles', 'furniture', 'fashion', 'photo studio', 'nails?', 'mehn?di',
  ],
  osm: { offices: ['graphic_design', 'design', 'advertising_agency'], crafts: ['graphic_design'] },
  overture: {
    categories: ['graphic_designer', 'web_designer', 'product_design', 'animation_studio'],
    officeCategories: [
      'design_service', 'professional_service', 'corporate_or_business_office', 'b2b_office_and_professional_service', 'media_service',
    ],
  },
  geoapify: { categories: ['office.advertising_agency'], companyCategories: [] },
  foursquare: {
    queries: ['design studio', 'graphic design', 'branding agency', 'web design'],
    categoryIds: {},
    relevant: /design studio|graphic|web(?:site)? design|animation|creative agency|brand/i,
  },
  scoring: {
    strong: STRONG,
    related: RELATED,
    weak: [],
    offTarget: [
      term('Interior design', /\binterior\s+(?:design(?:er|ers|ing)?|decorat\w+)\b|\bmodular\s+kitchens?\b/i),
      term('Printing', /\b(?:flex|offset|screen|digital)\s+printing\b|\bvisiting\s+cards?\b/i),
    ],
    redeeming: [],
    productBonus: false,
    labels: {
      backendTech: 'Design work',
      appDevelopment: 'Design tools and related work',
      marketingOnly: 'Interiors or printing without design work',
      aiBuildsSoftware: 'AI check: does design work',
      aiNotSoftwareCompany: 'AI check: not a design company',
    },
  },
  fitCheck: fitCheckFor({
    seeker: 'A student wants an internship or job in graphic, brand, UI/UX or motion design',
    wants: 'companies that do that kind of design',
    kinds: {
      design_studio: { label: 'design studio', means: 'graphic, brand, packaging, UI/UX, product or motion design for clients', good: true },
      creative_agency: { label: 'creative or marketing agency', means: 'advertising or digital agency that designs creatives, brands or websites for clients', good: true },
      product_company: { label: 'product company with design work', means: 'builds its own app or consumer product and the text shows design matters to it', good: true },
      interior_architecture: { label: 'interior design or architecture', means: 'interiors, architecture, furniture or modular kitchens' },
      printing_signage: { label: 'printing or signage', means: 'mainly prints things or makes sign boards' },
    },
    relevantWork: 'the text shows they design brands, graphics, packaging, interfaces, websites, animation or creatives.',
  }),
  line: lineFor({
    student: 'a design student',
    company: 'a design studio or agency',
    verbs: ['designs', 'makes', 'creates', 'builds', 'does', 'animates', 'runs'],
    examples: [
      'designs packaging for tea brands',
      'makes explainer animations for museums',
      'designs websites and logos for wineries',
      'creates brand identities for bookshops',
      'does UI design for chess apps',
    ],
    strong: STRONG,
    related: RELATED,
    tools: ['Figma', 'Photoshop', 'After Effects', 'Webflow'],
    topic: 'design',
    commonWords: ['packaging', 'websites', 'logos', 'brand', 'identities', 'animations'],
  }),
  people: {
    notFirstName,
    leaders: ['"creative director"', '"design lead"', '"art director"'],
    roles: [
      ['Creative Director', /\bcreative director\b/i],
      ['Art Director', /\bart director\b/i],
      ['Head of Design', /\bhead of (?:design|creative|ux)\b/i],
      ['Design Lead', /\b(?:design|ux|ui) (?:lead|manager)\b/i],
    ],
  },
});
