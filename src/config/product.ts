/**
 * What tells a product company's website from a development agency's (services/productSignals.ts). Edit freely.
 *
 * A company counts as selling its own product when the AI check names the product it sells and its site
 * shows more of the product signs below than agency signs (SCORE_POINTS.ownProduct in keywords.ts).
 */

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── Product signs ──────────────────────────────────────────────────────────

/** A pricing page: link path or link text. */
export const PRICING_PATH =
  /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:pricing|plans|plans-pricing|plans-and-pricing|pricing-plans|pricing-and-plans)(?:[\/.#?]|$)/i;
export const PRICING_TEXT =
  /^(?:pricing|plans|plans (?:&|and) pricing|pricing (?:&|and) plans|see (?:pricing|plans)|view (?:pricing|plans)|our plans|compare plans)$/i;
/** Prices by the month, year or user ("₹999/month", "$29 per user"). */
export const PRICE_PER_PERIOD =
  /(?:₹|\brs\.?\s?|\binr\s?|\$|\busd\s?|€|£)\s?\d[\d,]*(?:\.\d+)?\s*(?:\/|per|a)\s*(?:month|mo|year|yr|annum|user|seat|employee|agent|outlet)\b/i;

/** A product's calls to action: try it, see a demo. Not a "demo class" (coaching institutes). */
export const TRIAL_OR_DEMO =
  /\b(?:(?:start|begin) (?:a |your )?(?:\d+[- ]day )?free trial|free trial|try (?:it |us )?(?:for )?free|start (?:for )?free|get started (?:for )?free|sign up (?:for )?free|free forever|no credit card required|(?:book|request|schedule|get|see) (?:a |your )?(?:free |live |quick |personali[sz]ed )?demo(?! class| lecture| session)|watch (?:a |the )?demo)\b/i;

/**
 * Sign-up and login links into the product (by text, path or subdomain). Logins for clients, staff or
 * webmail are portals, not products.
 */
export const SIGNUP_TEXT =
  /^(?:sign ?up|sign ?in|log ?in|login|create (?:an? |your )?(?:free )?account|go to (?:the )?(?:app|dashboard)|open (?:the )?app|launch (?:the )?app|my account|dashboard)(?: (?:now|free|here))?$/i;
export const PORTAL_LOGIN =
  /\b(?:client|employee|staff|admin|webmail|e-?mail|partner|vendor|student|parent|teacher|franchise|dealer|distributor|member|candidate)s?\b/i;
export const SIGNUP_PATH =
  /^\/(?:login|log-in|signin|sign-in|signup|sign-up|app|dashboard|account\/login|users\/sign_in|auth\/login)(?:[\/.#?]|$)/i;
export const APP_SUBDOMAINS: ReadonlySet<string> = new Set([
  'account', 'accounts', 'app', 'apps', 'auth', 'console', 'dashboard', 'id', 'login', 'my', 'signin',
  'signup',
]);

/** Developer docs: a docs subdomain, path or link. */
export const DOCS_SUBDOMAINS: ReadonlySet<string> = new Set([
  'api', 'api-docs', 'apidocs', 'devdocs', 'developer', 'developers', 'doc', 'docs',
]);
export const DOCS_PATH = /^\/(?:docs|documentation|api-docs|api-reference|apis?|developers?|dev-docs)(?:[\/.#?]|$)/i;
export const DOCS_TEXT =
  /^(?:docs|documentation|api|apis|api docs|api documentation|api reference|developers|developer docs|developer portal|for developers)$/i;

/**
 * Investors: "backed by Accel", "a seed round", or a venture firm by name. Agencies are "backed by 10 years
 * of experience", so "backed by" needs investors after it.
 */
export const FUNDING =
  /\b(?:(?:backed|funded) by[^.]{0,80}?\b(?:investors?|ventures?|capital|vcs?|angels?|accelerators?|combinator)\b|(?:pre-)?seed (?:round|funding)|series [a-e] (?:round|funding|investment)|raised (?:a |its |our )?(?:\$|₹|usd|inr|rs\.?)\s?\d|venture[- ]backed|vc[- ]backed)/i;
export const INVESTORS: readonly string[] = [
  'Y Combinator', 'Sequoia', 'Peak XV', 'Accel', 'Lightspeed India', 'Lightspeed Venture', 'Blume Ventures',
  'Elevation Capital', 'Matrix Partners', 'Nexus Venture', 'Kalaari', 'Chiratae', 'Stellaris', '100X.VC',
  'Antler', 'Techstars', 'Better Capital', 'India Quotient', 'Prime Venture', 'Tiger Global',
  'Tribe Capital', 'Speciale Invest', 'Endiya', 'Venture Highway', 'Together Fund', 'Arkam Ventures',
  '3one4', 'Info Edge Ventures', 'Omidyar', 'Bessemer', 'General Catalyst', 'Insight Partners', 'Z47',
  'Kae Capital', 'Inflection Point Ventures', 'Venture Catalysts', 'Indian Angel Network', 'Mumbai Angels',
  'LetsVenture', 'Titan Capital', 'Rainmatter', 'Riverwalk', 'WEH Ventures', 'Java Capital',
  'Alteria Capital', 'Trifecta Capital', 'Stride Ventures', 'Orios Venture', 'pi Ventures',
  'Fireside Ventures', 'Jungle Ventures', 'Vertex Ventures', 'B Capital', 'Steadview', 'Alpha Wave', 'a16z',
  'Andreessen Horowitz', 'Khosla Ventures', 'Founders Fund',
];
export const INVESTOR_NAMES = new RegExp(`\\b(?:${INVESTORS.map(escapeRegExp).join('|')})\\b`, 'i');

/** Job boards startups use; agencies in India mostly don't. */
export const STARTUP_JOB_BOARDS: readonly string[] = [
  'lever.co', 'greenhouse.io', 'ashbyhq.com', 'workable.com', 'wellfound.com', 'angel.co',
  'smartrecruiters.com', 'recruitee.com', 'breezy.hr', 'teamtailor.com', 'rippling-ats.com',
  'ats.rippling.com', 'jobs.gem.com',
];

// ─── Agency signs ───────────────────────────────────────────────────────────

/** A menu of services, hiring developers out. */
export const SERVICES_TEXT =
  /^(?:(?:our )?services|services we (?:offer|provide)|what we (?:do|offer)|our expertise|hire (?:us|developers?|a developer|dedicated developers?))$/i;
export const SERVICES_PATH = /^\/(?:services?|our-services|what-we-do|hire|hire-[a-z0-9-]+)(?:[\/.#?]|$)/i;

/** A portfolio of client work. */
export const PORTFOLIO_TEXT = /^(?:portfolio|our portfolio|our work|our projects|projects|our clients|clients)$/i;
export const PORTFOLIO_PATH = /^\/(?:portfolio|our-work|work|projects|our-projects|clients|our-clients)(?:[\/.#?]|$)/i;

/** Asking for a quote or a consultation. */
export const QUOTE =
  /\b(?:get a (?:free )?quote|request (?:a )?(?:free )?quote|free quote|get (?:a |an )?(?:free )?estimate|request (?:a )?(?:free )?(?:proposal|estimate)|free consultation|book a (?:free )?consultation)\b/i;

/** How agencies talk about their work. */
export const CLIENT_WORK =
  /\b(?:our (?:happy |satisfied |valued )?clients|(?:happy|satisfied|valued) clients|for (?:our|their|its) clients|clients (?:across|worldwide|globally|around the (?:world|globe))|\d[\d,]*\+? (?:happy |satisfied )?clients|client(?:'s)? (?:projects|requirements|needs)|projects delivered|\d[\d,]*\+? projects)\b/i;
/** "White-label" only counts for services ("white-label web design"): a white-label platform or app is a product. */
export const OUTSOURCING =
  /\b(?:hire (?:dedicated |remote |expert |our )?(?:developers?|programmers?|engineers?)|hire (?:a )?dedicated team|dedicated (?:development|dev|software|remote|offshore) teams?|staff augmentation|outsourc\w*|offshore (?:development|team|software)|white[- ]label(?:led)? (?:for agencies|(?:(?:web|website|mobile|app|software|digital|marketing|seo|ppc|it) )*(?:design|development|engineering|services?|subcontracting|seo|ppc))|team extension|it staffing)\b/i;
export const DEV_COMPANY =
  /\b(?:(?:custom )?software development (?:company|services|agency|firm)|(?:web|website|mobile app|app|android app|ios app|ecommerce|e-commerce) development (?:company|services|agency|firm)|(?:it|digital) (?:services|solutions|consulting) (?:company|provider|firm)|it consulting|software consulting|digital agency|development agency)\b/i;

/** How each sign reads in "Why this score" (stored with the company, so keep existing wording). */
export const PRODUCT_SIGNS = {
  pricing: 'pricing page',
  trial: 'free trial or demo',
  signup: 'sign-up or login',
  docs: 'developer docs',
  app: 'its own app in the app stores',
  funding: 'investors',
  jobBoard: 'jobs on a startup job board',
} as const;

export const AGENCY_SIGNS = {
  services: 'services menu',
  portfolio: 'client portfolio',
  quote: 'asks for a quote',
  clients: 'talks about clients',
  outsourcing: 'hires out developers',
  devCompany: 'calls itself a development company',
} as const;

/** Signs shown but not weighed: product companies talk about their clients too. */
export const WEAK_AGENCY_SIGNS: ReadonlySet<string> = new Set([AGENCY_SIGNS.clients]);
