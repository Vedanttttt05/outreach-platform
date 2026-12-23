import { notFirstName, fitCheckFor, GENERAL_SOURCES, lineFor, PLACE_NAME_PATTERNS, TEACHING_NAME_PATTERNS } from './shared.js';
import { defineField, term, type Term } from './types.js';

// Finance and accounting: CA firms, tax and audit practices, advisory, investment and wealth firms. Edit freely.

const STRONG: readonly Term[] = [
  term('Statutory audit', /\b(?:statutory|internal|tax|bank|stock|concurrent)\s+audits?\b|\baudit\s+(?:and|&)\s+assurance\b|\bauditing\b/i),
  term('GST', /\bgst\b|\bgoods\s+and\s+services\s+tax\b/i),
  term('Company law compliance', /\broc\s+(?:filings?|compliances?)\b|\b(?:company|corporate)\s+law\b|\bsecretarial\s+compliance\b/i),
  term('Transfer pricing', /\btransfer\s+pricing\b/i),
  term('Business valuation', /\b(?:business|company|share)\s+valuations?\b|\bdue\s+diligence\b/i),
  term('Investment banking', /\binvestment\s+bank(?:ing|ers?)\b|\bmergers?\s+(?:and|&)\s+acquisitions?\b|\bfund\s?rais(?:e|ing)\b/i),
  term('Wealth management', /\bwealth\s+(?:management|advis\w+)\b|\bportfolio\s+management\b|\bmutual\s+funds?\b/i),
  term('Equity research', /\b(?:equity|investment)\s+research\b/i),
  term('Virtual CFO', /\bvirtual\s+cfo\b|\bcfo\s+services\b/i),
  term('Financial planning', /\bfinancial\s+(?:planning|modell?ing|analysis|advisory|reporting)\b/i),
  term('Taxation', /\b(?:income|direct|indirect|corporate|international)\s+tax(?:ation|es)?\b|\btaxation\b|\btax\s+(?:planning|filing|returns?|advisory)\b/i),
  term('Accounting', /\baccounting\b|\bbook-?\s?keeping\b|\baccounts\s+outsourcing\b/i),
];

const RELATED: readonly Term[] = [
  term('Tally', /\btally(?:\s*(?:prime|erp))?\b/i),
  term('QuickBooks', /\bquick\s?books\b/i),
  term('Zoho Books', /\bzoho\s+books\b/i),
  term('Xero', /\bxero\b/i),
  term('Payroll', /\bpayroll\b/i),
  term('Company registration', /\bcompany\s+(?:registration|incorporation|formation)\b/i),
];

export const finance = defineField({
  key: 'finance',
  label: 'Finance and accounting',
  companies: 'accounting and finance firms',
  work: 'finance or accounting work',
  experimental: false,
  defaults: { role: 'finance', jobTitle: 'finance analyst', intro: 'a final-year B.Com student' },
  sources: GENERAL_SOURCES,
  targeting: null,
  nameKeywords: [
    'chartered accountant', 'accountants', 'accounting', 'tax consult', 'taxation', 'tax advis', 'audit', 'bookkeeping',
    'finserv', 'fincorp', 'financial advis', 'financial consult', 'financial services', 'wealth', 'capital advis',
    'investment advis', 'corporate advis',
  ],
  notCompanyNames: [...PLACE_NAME_PATTERNS, ...TEACHING_NAME_PATTERNS, 
    // A listing named after the trade says nothing about who it is.
    String.raw`^(?:the\s+)?(?:chartered|cost)?\s*accountants?$`, String.raw`^(?:tax|financial|finance|investment|insurance)\s+(?:planners?|advis[eo]rs?|consultants?|agents?)$`,
    'atm', 'auditorium', 'lic', 'gold loan', 'money transfer', 'pawn'],
  osm: { offices: ['accountant', 'tax_advisor', 'financial', 'financial_advisor'], crafts: [] },
  overture: {
    categories: ['accountant', 'financial_advising', 'investing', 'private_equity_firm', 'stock_and_bond_broker', 'tax_law'],
    officeCategories: [
      'financial_service', 'professional_service', 'corporate_or_business_office', 'b2b_office_and_professional_service', 'b2b_service',
    ],
  },
  geoapify: {
    categories: ['office.accountant', 'office.tax_advisor', 'office.financial', 'office.financial_advisor'],
    companyCategories: ['office.accountant', 'office.tax_advisor', 'office.financial', 'office.financial_advisor'],
  },
  foursquare: {
    queries: ['chartered accountant', 'accounting firm', 'tax consultant', 'financial advisor'],
    categoryIds: {},
    relevant: /account|financ|tax|invest|audit/i,
  },
  scoring: {
    strong: STRONG,
    related: RELATED,
    weak: [],
    offTarget: [
      term('Loans', /\b(?:personal|home|gold|instant|car)\s+loans?\b|\bloan\s+agents?\b/i),
      term('Insurance sales', /\b(?:life|health|motor|term)\s+insurance\b/i),
    ],
    redeeming: [],
    productBonus: false,
    labels: {
      backendTech: 'Finance or accounting work',
      appDevelopment: 'Accounting tools and related work',
      marketingOnly: 'Loans or insurance without finance work',
      aiBuildsSoftware: 'AI check: does finance or accounting work',
      aiNotSoftwareCompany: 'AI check: not a finance company',
    },
  },
  fitCheck: fitCheckFor({
    seeker: 'A commerce student wants an internship or job in finance or accounting',
    wants: 'companies that do that work',
    kinds: {
      accounting_firm: { label: 'accounting, tax or audit firm', means: 'chartered accountants, audit, tax, bookkeeping or compliance for clients', good: true },
      advisory_investment: { label: 'finance advisory or investment firm', means: 'financial advisory, valuation, investment banking, research, wealth or fund management', good: true },
      fintech: { label: 'finance company or fintech', means: 'runs its own lending, payments, broking or finance platform', good: true },
      loan_insurance_agent: { label: 'loan or insurance agent', means: 'sells loans, insurance policies or credit cards for banks and insurers' },
      law_firm: { label: 'law firm', means: 'legal practice, without accounting or tax work' },
    },
    relevantWork: 'the text shows they do accounting, audit, tax, compliance, financial analysis, valuation or investment work.',
  }),
  line: lineFor({
    student: 'a commerce student',
    company: 'an accounting or finance firm',
    verbs: ['handles', 'does', 'manages', 'runs', 'prepares', 'audits', 'files', 'advises'],
    examples: [
      'handles GST and tax filing for tea exporters',
      'does statutory audits for sports clubs',
      'manages the books of bakeries',
      'advises farmers on land sales and tax',
      'manages investments for retired pilots',
    ],
    strong: STRONG,
    related: RELATED,
    tools: ['Tally', 'QuickBooks', 'Zoho Books', 'Xero'],
    topic: 'finance',
    commonWords: ['filing', 'audits', 'statutory', 'books', 'startups'],
    topicWording: { Taxation: 'tax', 'Business valuation': 'valuation', 'Virtual CFO': 'virtual CFO' },
  }),
  people: {
    notFirstName,
    leaders: ['CFO', 'partner', '"chartered accountant"'],
    roles: [
      ['CFO', /\bcfo\b|\bchief financ\w+\b/i],
      ['Finance Head', /\b(?:head of finance|finance (?:head|manager|director|controller))\b/i],
      ['Chartered Accountant', /\bchartered accountant\b|\bFCA\b|\bACA\b/],
    ],
  },
});
