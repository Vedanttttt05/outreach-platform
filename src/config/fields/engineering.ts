import { notFirstName, fitCheckFor, GENERAL_SOURCES, lineFor, PLACE_NAME_PATTERNS, TEACHING_NAME_PATTERNS } from './shared.js';
import { defineField, term, type Term } from './types.js';

// Core engineering: mechanical, civil, electrical. Manufacturers, contractors and engineering consultants. Edit freely.

const STRONG: readonly Term[] = [
  term('CNC machining', /\bcnc\b|\bvmc\b|\bprecision\s+(?:machining|components?|engineering)\b/i),
  term('Sheet metal', /\bsheet\s+metal\b/i),
  term('Fabrication', /\bfabricat(?:ion|ors?|ed)\b/i),
  term('Tool and die', /\btool\s*(?:and|&)\s*die\b|\bdies?\s+(?:and|&)\s+mou?lds?\b|\binjection\s+mou?ld\w*\b|\bdie\s+casting\b/i),
  term('Industrial automation', /\b(?:industrial|factory|process)\s+automation\b|\bplc\b|\bscada\b/i),
  term('Special purpose machines', /\bspecial\s+purpose\s+machines?\b|\bspms?\b/i),
  term('Control panels', /\b(?:control|electrical|distribution|switchgear)\s+panels?\b|\bswitchgears?\b/i),
  term('HVAC', /\bhvac\b|\bmep\b/i),
  term('Structural design', /\bstructural\s+(?:design|engineering|analysis|consult\w+|audit)\b/i),
  term('Building construction', /\bcivil\s+(?:engineering|construction|contractors?|works?)\b|\bturnkey\s+(?:projects?|contract\w*)\b|\bepc\b/i),
  term('Product design', /\bproduct\s+(?:design|development)\b|\breverse\s+engineering\b/i),
  term('Manufacturing', /\bmanufactur(?:er|ers|ing)\b/i),
];

const RELATED: readonly Term[] = [
  term('AutoCAD', /\bauto\s?cad\b/i),
  term('SolidWorks', /\bsolid\s?works\b/i),
  term('CATIA', /\bcatia\b/i),
  term('ANSYS', /\bansys\b/i),
  term('Revit', /\brevit\b/i),
  term('STAAD', /\bstaad\b/i),
  term('Quality control', /\bquality\s+(?:control|assurance|inspection)\b|\biso\s*9001\b/i),
  term('Plant maintenance', /\b(?:plant|preventive|machine)\s+maintenance\b/i),
];

export const engineering = defineField({
  key: 'engineering',
  label: 'Core engineering (mechanical, civil, electrical)',
  companies: 'manufacturers and engineering firms',
  work: 'engineering work',
  experimental: true,
  defaults: { role: 'mechanical engineering', jobTitle: 'mechanical engineer', intro: 'a final-year Mechanical Engineering student' },
  sources: GENERAL_SOURCES,
  targeting: null,
  nameKeywords: [
    'engineering', 'engineers', 'fabricat', 'automation', 'industries', 'precision', 'infra', 'construction', 'consulting eng',
    'structural', 'machine tools', 'toolings', 'electricals', 'mechatronics', 'castings', 'forgings',
  ],
  notCompanyNames: [
    ...PLACE_NAME_PATTERNS, ...TEACHING_NAME_PATTERNS,
    'repair', 'garage', 'hardware', 'laptops?', 'computers', 'mobiles', 'insurance', 'home automation', 'software', 'infotech',
  ],
  osm: { offices: ['engineer', 'construction_company', 'construction'], crafts: ['metal_construction'], filters: ['["man_made"="works"]["name"]'] },
  overture: {
    categories: [
      'industrial_equipment_manufacturer', 'manufacturer', 'engineering_service', 'metal_fabricator', 'steel_fabricator',
      'iron_fabricator', 'automation_service', 'machine_shop', 'structural_engineer', 'auto_manufacturer', 'plastic_manufacturer',
      'appliance_manufacturer', 'rubber_and_plastics_manufacturer',
    ],
    officeCategories: [
      'manufacturer', 'corporate_or_business_office', 'building_or_construction_service', 'b2b_industrial_and_machine_service',
      'technical_service', 'b2b_service', 'b2b_office_and_professional_service', 'professional_service', 'industrial_facility_or_service',
    ],
  },
  geoapify: { categories: ['production.factory', 'office.company', 'building.industrial'], companyCategories: ['production.factory'] },
  foursquare: {
    queries: ['engineering company', 'manufacturer', 'industrial automation', 'construction company'],
    categoryIds: {},
    relevant: /engineer|manufactur|factory|industrial|construction/i,
  },
  scoring: {
    strong: STRONG,
    related: RELATED,
    weak: [],
    offTarget: [term('Trading', /\b(?:authori[sz]ed\s+)?(?:dealers?|distributors?|traders?|stockists?|wholesalers?)\b/i)],
    redeeming: [],
    productBonus: false,
    labels: {
      backendTech: 'Engineering work',
      appDevelopment: 'Engineering tools and related work',
      marketingOnly: 'Dealer or trader without engineering work',
      aiBuildsSoftware: 'AI check: does engineering work',
      aiNotSoftwareCompany: 'AI check: not an engineering company',
    },
  },
  fitCheck: fitCheckFor({
    seeker: 'An engineering student wants an internship or job in mechanical, civil or electrical engineering',
    wants: 'companies that do that work',
    kinds: {
      manufacturer: { label: 'manufacturer', means: 'makes machines, components, equipment or other products in its own plant or workshop', good: true },
      engineering_services: { label: 'engineering or design consultancy', means: 'engineering design, automation, structural, MEP or EPC work for clients', good: true },
      construction: { label: 'construction company', means: 'builds buildings, roads or infrastructure as a contractor or developer', good: true },
      dealer_trader: { label: 'dealer or trader', means: "resells or distributes other companies' products without making them" },
      repair_shop: { label: 'repair or maintenance shop', means: 'repairs vehicles, appliances or electronics' },
      software_company: { label: 'software company', means: 'mainly builds software, apps or websites' },
    },
    relevantWork: 'the text shows they design, manufacture, build, automate or test physical things.',
  }),
  line: lineFor({
    student: 'an engineering student',
    company: 'an engineering company',
    verbs: ['makes', 'manufactures', 'builds', 'designs', 'installs', 'fabricates', 'develops', 'does'],
    examples: [
      'makes conveyor systems for biscuit factories',
      'designs steel structures for aircraft hangars',
      'manufactures gearboxes for ski lifts',
      'builds control panels for cinema screens',
      'does HVAC design for greenhouses',
    ],
    strong: STRONG,
    related: RELATED,
    tools: ['AutoCAD', 'SolidWorks', 'CATIA', 'ANSYS', 'Revit', 'STAAD'],
    topic: 'engineering',
    commonWords: ['systems', 'panels', 'control', 'steel', 'structures'],
  }),
  people: {
    notFirstName,
    leaders: ['"plant head"', '"project manager"', '"design engineer"'],
    roles: [
      ['Plant Head', /\bplant (?:head|manager)\b|\bworks manager\b/i],
      ['Project Manager', /\bproject (?:manager|head|director)\b/i],
      ['Engineering Head', /\b(?:head of engineering|chief engineer|design head|production (?:head|manager))\b/i],
    ],
  },
});
