import { defineField, term, type BigCompany, type OpeningRules, type Term } from './types.js';
import { MAX_WORK_WORDS } from '../personalization.js';
import { PLACE_NAME_PATTERNS } from './shared.js';

// Software companies: agencies, IT services and product startups. Edit freely.

const BACKEND_TERMS: readonly Term[] = [
  term('Node.js', /\bnode\s?\.?\s?js\b/i),
  term('Express.js', /\bexpress\s?\.?\s?js\b/i),
  term('NestJS', /\bnest\s?\.?\s?js\b/i),
  term('MERN', /\bmern\b/i),
  term('MEAN stack', /\bmean\s+stack\b/i),
  term('Python', /\bpython\b/i),
  term('Django', /\bdjango\b/i),
  term('Flask', /\bflask\b/i),
  term('FastAPI', /\bfast\s?api\b/i),
  term('Java', /\bjava\b(?!\s*script)/i),
  term('Spring Boot', /\bspring\s?boot\b|\bspring\s+(?:framework|mvc|cloud)\b/i),
  term('.NET', /(?<![\w.])\.net\b(?!\w)|\basp\.net\b|\bdot\s?net\b/i),
  term('C#', /(?<![\w#])c#(?![\w#])/i),
  term('Go', /\bgolang\b|(?<=(?:[,/(]|\band)\s*)Go(?=\s*(?:[,/)]|and\b|&))/),
  term('Ruby on Rails', /\bruby\s+on\s+rails\b/i),
  term('Laravel', /\blaravel\b/i),
  term('PHP development', /\bphp\s+develop(?:er|ers|ment)\b/i),
  term('REST API', /\brest(?:ful)?\s*apis?\b/i),
  term('Microservices', /\bmicro-?\s?services?\b/i),
  term('Backend', /\bback[\s-]?end\b/i),
  term('Full stack', /\bfull[\s-]?stack\b/i),
  term('PostgreSQL', /\bpostgre(?:s|sql)\b/i),
  term('MongoDB', /\bmongo\s?db\b/i),
  term('MySQL', /\bmysql\b/i),
];

const APP_TERMS: readonly Term[] = [
  term('Mobile apps', /\bmobile\s+app(?:lication)?s?\b/i),
  term('Android', /\bandroid\b/i),
  term('iOS', /\bios\b/i),
  term('Flutter', /\bflutter\b/i),
  term('React Native', /\breact[\s-]?native\b/i),
  term('SaaS', /\bsaas\b/i),
  term('Custom software', /\bcustom\s+software\b/i),
];

/** Site builders: a company that only works with these writes no backend code. */
const CMS_TERMS: readonly Term[] = [
  term('WordPress', /\bword\s?press\b/i),
  term('Shopify', /\bshopify\b/i),
  term('Wix', /\bwix\b/i),
  term('Webflow', /\bwebflow\b/i),
  term('Squarespace', /\bsquarespace\b/i),
  term('Elementor', /\belementor\b/i),
  term('WooCommerce', /\bwoo\s?commerce\b/i),
];

const MARKETING_TERMS: readonly Term[] = [
  term('Digital marketing', /\bdigital\s+marketing\b/i),
  term('SEO', /\bseo\b|\bsearch\s+engine\s+optimi[sz]ation\b/i),
  term('Social media marketing', /\bsocial\s+media\s+(?:marketing|management|optimi[sz]ation)\b|\bsmm\b/i),
  term('PPC', /\bppc\b|\bpay[\s-]per[\s-]click\b|\bgoogle\s+ads\b/i),
  term('Content marketing', /\bcontent\s+marketing\b/i),
];

/** Development services; their presence cancels the marketing-only penalty. */
const DEV_SERVICE_TERMS: readonly Term[] = [
  term('Web development', /\bweb(?:site)?\s+(?:app(?:lication)?\s+)?development\b/i),
  term('Software development', /\bsoftware\s+development\b/i),
  term('App development', /\b(?:mobile\s+)?app(?:lication)?\s+development\b/i),
  term('Product development', /\bproduct\s+(?:development|engineering)\b/i),
  term('Web applications', /\bweb\s+app(?:lication)?s\b/i),
  term('API development', /\bapi\s+(?:development|integration)\b/i),
  term('ERP/CRM development', /\b(?:erp|crm)\s+(?:development|software|solutions?)\b/i),
];

const WORK_EXAMPLES: readonly string[] = [
  'builds project portfolio management software for PMOs',
  'makes billing software for clinics',
  'builds React Native apps with Node.js backends',
  'develops ERP software for manufacturers',
  'helps clinics manage appointments and billing',
];

/** Backend, full-stack and internship openings, for someone starting out. */
const OPENINGS: OpeningRules = {
  about: 'backend, full-stack and intern roles',
  roles: [term('Backend', /\bback[\s-]?end\b/i), term('Full stack', /\bfull[\s-]?stack\b/i)],
  plainTitle: /^\s*(?:(?:founding|junior|jr\.?|associate|graduate)\s+)?(?:(?:software|product|founding|web)\s+(?:development\s+)?(?:engineer|developer)|sde|swe|engineer|developer)\b/i,
  internship: /\bintern(?:s|ships?)?\b/i,
  tooSenior:
    /\b(?:senior|sr|lead|leads|leader|leadership|principal|staff|head|chief|cto|vp|avp|president|director|manager|architect|expert|iii|iv)\b|\b(?:engineer|developer|sde)[\s-]*[3-9]\b/i,
  otherWork:
    /\b(?:hr|human resources?|people|talent|recruit\w*|marketing|growth|seo|content|copywrit\w*|writ(?:er|ing)|editor\w*|social media|brand\w*|sales|business|bd|partnerships?|account(?:s|ing|ant)?|finance|investment|audit\w*|tax\w*|legal|law|company secretary|operations|ops|founder'?s?'? office|supply chain|procurement|customer|support|product manage\w*|project manage\w*|program manage\w*|event\w*|design|designer|ui|ux|graphic|video|photo\w*|mba|strategy|consult\w*|community|admin\w*|mechanical|electrical|civil|hardware|teaching|teacher)\b/i,
  maxYears: 3,
  inText:
    /(?<!\b(?:senior|sr\.?|lead|principal|staff|head of)\s+(?:\w+\s+)?)\b(?:(?:back[\s-]?end|full[\s-]?stack)\s+(?:software\s+)?(?:developers?|engineers?|intern(?:s|ships?)?)|(?:software|sde|developer|development|engineering|tech(?:nology)?|web|python|java|node(?:\.?js)?)\s+(?:engineer(?:ing)?\s+|developer\s+)?intern(?:s|ships?)?)\b/i,
  ycRole: 'software-engineer',
};

/**
 * Product companies too big to answer a cold email, with where to apply instead. Every field already skips
 * most of them (EXCLUDED_COMPANY_DOMAINS in keywords.ts); this adds their careers pages. The boards are read
 * every day: each was checked on 24 Dec 2026.
 */
const BIG_COMPANIES: readonly BigCompany[] = [
  { name: 'Razorpay', domain: 'razorpay.com', careers: 'https://razorpay.com/careers/', board: 'https://job-boards.greenhouse.io/razorpaysoftwareprivatelimited' },
  { name: 'Groww', domain: 'groww.in', careers: 'https://groww.in/careers', board: 'https://job-boards.eu.greenhouse.io/groww' },
  { name: 'InMobi', domain: 'inmobi.com', careers: 'https://www.inmobi.com/company/careers', board: 'https://job-boards.greenhouse.io/inmobi' },
  { name: 'CRED', domain: 'cred.club', careers: 'https://careers.cred.club/openings', board: 'https://jobs.lever.co/cred' },
  { name: 'Meesho', domain: 'meesho.com', careers: 'https://www.meesho.com/careers', board: 'https://jobs.lever.co/meesho' },
  { name: 'Paytm', domain: 'paytm.com', careers: 'https://paytm.com/careers/', board: 'https://jobs.lever.co/paytm' },
  // On job boards that have no public API (Workday, SmartRecruiters, Darwinbox...).
  { name: 'Postman', domain: 'postman.com', careers: 'https://www.postman.com/company/careers/' },
  { name: 'Cashfree Payments', domain: 'cashfree.com', careers: 'https://www.cashfree.com/careers/' },
  { name: 'BrowserStack', domain: 'browserstack.com', careers: 'https://www.browserstack.com/careers' },
  { name: 'Freshworks', domain: 'freshworks.com', careers: 'https://careers.smartrecruiters.com/Freshworks' },
  { name: 'PhonePe', domain: 'phonepe.com', careers: 'https://www.phonepe.com/careers/' },
  { name: 'Zerodha', domain: 'zerodha.com', careers: 'https://careers.zerodha.com/' },
  { name: 'Swiggy', domain: 'swiggy.com', careers: 'https://careers.swiggy.in/' },
  { name: 'Zomato', domain: 'zomato.com', careers: 'https://www.eternal.com/careers/' },
  { name: 'Zoho', domain: 'zoho.com', careers: 'https://www.zoho.com/careers/' },
  { name: 'ShareChat', domain: 'sharechat.com', careers: 'https://sharechat.com/careers' },
  { name: 'Upstox', domain: 'upstox.com', careers: 'https://upstox.com/careers/' },
  { name: 'Practo', domain: 'practo.com', careers: 'https://careers.practo.com/practo/' },
  { name: 'Urban Company', domain: 'urbancompany.com', careers: 'https://careers.urbancompany.com/' },
];

export const software = defineField({
  key: 'software',
  label: 'Software',
  companies: 'software companies',
  work: 'backend work',
  experimental: false,
  defaults: { role: 'backend', jobTitle: 'backend engineer', intro: 'a final-year Computer Engineering student' },
  // Startups first: a company is stored as the first source lists it, and the others fill in the rest.
  sources: ['yc', 'hn', 'wikidata', 'list', 'overpass', 'overture', 'geoapify', 'foursquare', 'mca', 'github'],
  targeting: {
    agencyKinds: ['software_services', 'marketing_agency'],
    otherKinds: ['it_hardware_networking', 'training_institute', 'staffing_recruitment', 'other'],
    agencySigns: 3,
    // On top of SCORE_POINTS: a typical agency (7) drops to 3, below a startup that only lists info@ (5 or 6).
    points: { clientWork: -4, hiringNow: 2, matchingOpening: 3, funded: 2 },
    openings: OPENINGS,
    maps: { sources: ['overpass', 'overture', 'geoapify', 'foursquare'], onByDefault: false },
    outsideCities: true,
    bigCompanies: BIG_COMPANIES,
  },
  /** Name fragments typical of small Indian IT, software and web agencies. */
  nameKeywords: [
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
  ],
  notCompanyNames: [
    ...PLACE_NAME_PATTERNS,
    'institute', 'academy', 'classes', 'coaching', 'school',
    // Hardware shops and repair counters, often listed as "IT services"
    'repair', 'laptops?', 'computers', 'mobiles',
    'insurance',
  ],
  osm: {
    offices: ['it', 'company', 'software', 'telecommunication'],
    crafts: ['software'],
  },
  overture: {
    categories: [
      'software_development',
      'information_technology_company',
      'web_designer',
      'it_consultant',
      'it_service_and_computer_repair',
    ],
    officeCategories: [
      'technical_service',
      'corporate_or_business_office',
      'professional_service',
      'b2b_office_and_professional_service',
      'b2b_service',
      'b2b_science_and_technology_service',
      'design_service',
    ],
  },
  geoapify: {
    categories: [
      'office.it',
      'office.company',
      'office.telecommunication',
      'office.consulting',
      'building.office',
      'building.commercial',
    ],
    companyCategories: ['office.it', 'office.company', 'office.telecommunication'],
  },
  foursquare: {
    queries: [
      'software company',
      'web development',
      'IT services',
      'app development',
    ],
    categoryIds: {
      'Software Company': '63be6904847c3692a84b9b91',
      'IT Service': '52f2ab2ebcbc57f1066b8b36',
      'Technology Business': '63be6904847c3692a84b9b90',
      'Tech Startup': '4bf58dd8d48988d125941735',
      'Website Designer': '63be6904847c3692a84b9b92',
    },
    relevant: /software|technology business|tech startup|it services?|information technology|web(?:site)? (?:design|develop)|app develop|computer programming/i,
  },
  scoring: {
    strong: BACKEND_TERMS,
    related: APP_TERMS,
    weak: CMS_TERMS,
    offTarget: MARKETING_TERMS,
    redeeming: DEV_SERVICE_TERMS,
    productBonus: true,
    labels: {},
  },
  fitCheck: {
    kinds: {
      software_products: 'builds its own software products',
      software_services: 'builds software for clients',
      it_hardware_networking: 'IT hardware, networking or maintenance',
      training_institute: 'training institute or course seller',
      staffing_recruitment: 'staffing or recruitment agency',
      marketing_agency: 'marketing agency',
      other: 'not a software business',
      unclear: 'unclear from the website',
    },
    good: ['software_products', 'software_services'],
    products: { kind: 'software_products', otherwise: 'software_services' },
    workKey: 'backendWork',
    prompt: `You classify Indian companies from their website text. A computer engineering student wants a backend developer internship and only wants companies that write software.
Reply with JSON only: {"kind": "...", "product": "...", "backendWork": true or false, "reason": "..."}

kind is exactly one of:
- "software_products": the main business is its own software product that customers sign up for, subscribe to or buy (a SaaS, an app, a platform). Its name goes in "product".
- "software_services": builds websites, apps or custom software for clients. This includes outsourcing, ERP or CRM implementation, and Microsoft, Salesforce or Zoho partners, even when the text calls the work "products" or "platforms".
- "it_hardware_networking": sells, installs or maintains computers, networks, CCTV, servers or IT infrastructure (AMC)
- "training_institute": sells courses, training, certifications or coaching
- "staffing_recruitment": recruitment, staffing or manpower services
- "marketing_agency": digital marketing, SEO, social media or branding, without building software
- "other": any other business (manufacturing, trading, consulting, government, NGO...)
- "unclear": the text doesn't say what they do

product: the name of the company's own product exactly as the text writes it, or "" when they build software for clients or the text names no product. A category such as "ERP software" or "mobile apps" is not a name.
backendWork is true only if the text shows they write server-side code: APIs, backends, web applications, databases, cloud services or custom software. Websites built only with WordPress, Shopify or Wix don't count.
reason: at most 20 words, based only on the text.`,
  },
  line: {
    verbs: ['builds', 'makes', 'develops', 'creates', 'designs', 'runs', 'automates', 'helps', 'works on'],
    verbHint: 'builds, makes, develops, runs or helps',
    examples: WORK_EXAMPLES,
    prompt: `You help a computer engineering student write a short, plain email to a software company.
From the facts given, say what the company builds, as the end of the sentence "I saw that <company> ...".
Reply with that phrase only: start with the verb, and don't repeat "I saw that" or the company name.
Good answers for other companies (never copy them):
${WORK_EXAMPLES.join('\n')}
Rules:
- Start with builds, makes, develops or runs. Use helps only as "helps <customers> <do something>", never "helps build".
- 4 to ${MAX_WORK_WORDS} words about one thing: the main product, or the kind of software and who it is for.
- At most two technologies, only if they are central to the company.
- Words a developer would use in conversation. Never use: solutions, services, various, range, including, such as, utilize, leverage, high-performance, innovative, cutting-edge, tailored, seamless, global, expertise. Say AI plainly, never AI-powered, AI-driven or AI-enabled.
- No "you", "your", "we", "our", "their" or "I".`,
    fallbackWork: 'works on {{topServiceOrTech}} projects',
    fallbackTopic: 'software',
    topicPriority: [
      'NestJS', 'Express.js', 'Django', 'FastAPI', 'Flask', 'Spring Boot', 'Laravel', 'Ruby on Rails', '.NET', 'MERN',
      'MEAN stack', 'Node.js', 'Python', 'Go', 'Java', 'C#', 'Flutter', 'React Native', 'Android', 'iOS', 'SaaS',
      'Microservices', 'PostgreSQL', 'MongoDB', 'MySQL', 'REST API', 'Custom software', 'Mobile apps', 'Full stack',
      'Backend',
    ],
    topicWording: {
      MERN: 'MERN stack',
      'MEAN stack': 'MEAN stack',
      'Custom software': 'custom software',
      'Mobile apps': 'mobile app',
      'Full stack': 'full-stack',
      Backend: 'backend',
      Microservices: 'microservices',
    },
    serviceWording: { 'ERP/CRM development': 'ERP and CRM' },
    unspecific: [
      'Backend', 'Full stack', 'REST API', 'Microservices', 'Custom software', 'Mobile apps', 'SaaS',
    ],
  },
  people: { leaders: ['CTO', '"engineering manager"', '"tech lead"'], roles: [] },
});
