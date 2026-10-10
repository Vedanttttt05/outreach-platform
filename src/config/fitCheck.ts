// The local model's check of what a company actually does (services/fitCheck.ts). Edit freely.
// Points for its verdicts are SCORE_POINTS.aiBuildsSoftware / aiNotSoftwareCompany in keywords.ts.

/** What a company can be. The first two build software; "unclear" changes nothing. */
export const COMPANY_KINDS = {
  software_products: 'builds its own software products',
  software_services: 'builds software for clients',
  it_hardware_networking: 'IT hardware, networking or maintenance',
  training_institute: 'training institute or course seller',
  staffing_recruitment: 'staffing or recruitment agency',
  marketing_agency: 'marketing agency',
  other: 'not a software business',
  unclear: 'unclear from the website',
} as const;

export type CompanyKind = keyof typeof COMPANY_KINDS;

export const SOFTWARE_KINDS: readonly CompanyKind[] = ['software_products', 'software_services'];

/** Homepage text sent to the model. */
export const FIT_CHECK_TEXT_CHARS = 2_000;

/**
 * Words that describe a kind of software rather than name one: "ERP software" or "CRM platform" from a
 * company that builds them for clients is not a product of its own.
 */
export const GENERIC_PRODUCT_WORDS = [
  'a', 'an', 'the', 'our', 'and', 'for', 'of', 'with',
  'ai', 'analytics', 'app', 'apps', 'application', 'applications', 'automation', 'billing', 'blockchain',
  'business', 'cloud', 'consulting', 'crm', 'custom', 'dashboard', 'data', 'design', 'development', 'digital',
  'ecommerce', 'enterprise', 'erp', 'hrms', 'infotech', 'inventory', 'iot', 'it', 'lms', 'management',
  'marketing', 'mobile', 'online', 'platform', 'platforms', 'portal', 'pos', 'product', 'products', 'saas',
  'security', 'service', 'services', 'smart', 'software', 'softwares', 'solution', 'solutions', 'suite', 'system',
  'systems', 'tech', 'technologies', 'technology', 'tool', 'tools', 'web', 'website', 'websites',
];

export const FIT_CHECK_SYSTEM_PROMPT = `You classify Indian companies from their website text. A computer engineering student wants a backend developer internship and only wants companies that write software.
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
reason: at most 20 words, based only on the text.`;
