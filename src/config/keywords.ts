/**
 * Editable lists every field shares: cities, mailboxes, large employers, training institutes and points.
 * What makes a company relevant to your field is in config/fields/.
 */

import { term, type Term } from './fields/types.js';

// ─── Company names ──────────────────────────────────────────────────────────

/**
 * Large employers, skipped at discovery: the target is small companies, and big-company
 * info@/careers@ inboxes don't answer cold internship emails. Matched against the website
 * domain (subdomains included). Edit freely.
 */
export const EXCLUDED_COMPANY_DOMAINS: readonly string[] = [
  // Indian IT services
  'tcs.com', 'infosys.com', 'wipro.com', 'hcltech.com', 'hcl.com', 'techmahindra.com', 'ltimindtree.com',
  'lntinfotech.com', 'mindtree.com', 'ltts.com', 'mphasis.com', 'hexaware.com', 'hexawarecareers.com', 'persistent.com',
  'zensar.com',
  'birlasoft.com', 'kpit.com', 'cybage.com', 'coforge.com', 'cyient.com', 'tataelxsi.com', 'mastek.com',
  'happiestminds.com', 'sonata-software.com',
  // Global tech, consulting, banks
  'accenture.com', 'cognizant.com', 'capgemini.com', 'ibm.com', 'redhat.com', 'oracle.com', 'microsoft.com',
  'amazon.com', 'amazon.in', 'sap.com', 'vmware.com', 'dell.com', 'hp.com', 'hpe.com', 'cisco.com', 'intel.com',
  'nvidia.com', 'qualcomm.com', 'adobe.com', 'salesforce.com', 'atos.net', 'nttdata.com', 'dxc.com',
  'deloitte.com', 'pwc.com', 'pwc.in', 'ey.com', 'kpmg.com', 'siemens.com', 'bosch.com', 'bosch.in',
  'tomtom.com', 'slb.com', 'barclays.com', 'citi.com', 'jpmorganchase.com', 'db.com', 'ubs.com', 'ril.com',
  'here.com', 'lionbridge.com',
  // Telecom
  'airtel.in', 'airtel.com', 'jio.com', 'myvi.in', 'bsnl.co.in',
  // Large Indian product companies: interns come through campus drives and careers pages, and the
  // inboxes on their sites are for customers. Companies stored before they were listed here lose
  // SCORE_POINTS.largeEmployer instead.
  'flipkart.com', 'myntra.com', 'swiggy.com', 'zomato.com', 'blinkit.com', 'olacabs.com', 'olaelectric.com',
  'paytm.com', 'phonepe.com', 'razorpay.com', 'byjus.com', 'cred.club', 'groww.in', 'zerodha.com', 'meesho.com',
  'nykaa.com', 'makemytrip.com', 'goibibo.com', 'oyorooms.com', 'cars24.com', 'policybazaar.com', 'naukri.com',
  'infoedge.in', '99acres.com', 'jeevansathi.com', 'freshworks.com', 'zoho.com', 'inmobi.com', 'dream11.com',
  'sharechat.com', 'unacademy.com', 'upgrad.com', 'pw.live', 'bigbasket.com', 'lenskart.com', 'delhivery.com',
  'udaan.com', 'licious.in', 'rapido.bike', 'pinelabs.com', 'bharatpe.com', 'mobikwik.com', 'justdial.com',
  'indiamart.com', 'nobroker.in', 'housing.com', 'practo.com', '1mg.com', 'pharmeasy.in', 'urbancompany.com',
  'spinny.com', 'ixigo.com', 'yatra.com', 'cleartrip.com', 'bookmyshow.com', 'firstcry.com', 'vedantu.com',
  'upstox.com', 'angelone.in', 'acko.com', 'godigit.com', 'browserstack.com', 'postman.com', 'icertis.com',
  'innovaccer.com', 'leadsquared.com', 'ofbusiness.com', 'zetwerk.com', 'moglix.com', 'purplle.com', 'cult.fit',
  'urbanladder.com', 'pepperfry.com', 'redcliffelabs.com', 'orangehealth.in', 'quickheal.co.in',
];

/**
 * The same large employers by name, for places without a website (OSM often has a bare "IBM" or
 * "Cognizant" office). Written in normalized form ("&" -> "and", no "pvt ltd") and matched as a
 * name prefix. Only applied when there's no website, so "Amazon Web Solutions" with its own
 * domain is still kept.
 */
export const EXCLUDED_COMPANY_NAMES: readonly string[] = [
  'tata consultancy', 'tcs', 'infosys', 'wipro', 'hcl', 'tech mahindra', 'ltimindtree', 'lti mindtree', 'lti',
  'mindtree', 'l and t', 'larsen and toubro', 'mphasis', 'hexaware', 'persistent systems', 'zensar', 'birlasoft',
  'kpit', 'cybage', 'coforge', 'cyient', 'tata elxsi', 'mastek', 'eclerx', 'accenture', 'cognizant', 'capgemini',
  'ibm', 'red hat', 'oracle', 'microsoft', 'amazon', 'vmware', 'cisco', 'intel', 'nvidia', 'qualcomm', 'adobe',
  'salesforce', 'atos', 'ntt data', 'dxc', 'deloitte', 'pwc', 'kpmg', 'ernst and young', 'siemens', 'bosch',
  'tomtom', 'schlumberger', 'here technologies', 'lionbridge', 'jio', 'airtel', 'vodafone', 'mtnl',
  'bsnl',
];

/** True when a normalized company name is, or starts with, one of EXCLUDED_COMPANY_NAMES. */
export function isExcludedCompanyName(normalizedName: string): boolean {
  return EXCLUDED_COMPANY_NAMES.some((name) => normalizedName === name || normalizedName.startsWith(`${name} `));
}

// ─── OpenStreetMap (Overpass) ───────────────────────────────────────────────

/** Elements tagged with any of these keys are infrastructure or places, never employers. */
export const OSM_EXCLUDED_KEYS: readonly string[] = [
  'highway',
  'railway',
  'public_transport',
  'place',
  'boundary',
  'natural',
  'waterway',
  'leisure',
  'sport',
  'tourism',
  'historic',
  'aeroway',
  'power',
  'barrier',
  'military',
];

/** Amenities that match name keywords but aren't software employers (training institutes, cafes...). */
export const OSM_EXCLUDED_AMENITIES: readonly string[] = [
  'parking',
  'parking_entrance',
  'bus_station',
  'school',
  'college',
  'university',
  'training',
  'prep_school',
  'driving_school',
  'internet_cafe',
  'cafe',
  'restaurant',
  'fast_food',
  'food_court',
  'atm',
  'bank',
  'toilets',
  'place_of_worship',
  'hospital',
  'clinic',
  'fuel',
  'marketplace',
  'library',
];

export const OSM_EXCLUDED_OFFICES: readonly string[] = [
  'educational_institution',
  'government',
  'religion',
  'political_party',
  'ngo',
  'association',
  'diplomatic',
];

// ─── Overture Maps (open places data from Meta, Microsoft, AWS, TomTom...) ──

/** Overture's 0-1 confidence that a place exists; near-zero scores are mostly stale listings. */
export const OVERTURE_MIN_CONFIDENCE = 0.1;

// ─── Geoapify ───────────────────────────────────────────────────────────────

// ─── Foursquare ─────────────────────────────────────────────────────────────

/** Results whose categories are all retail (computer shops etc.) are dropped even if the name matches. */
export const RETAIL_CATEGORY_REGEX = /\b(?:store|shop|retail|repair|reseller|mall)\b/i;

// ─── GitHub ─────────────────────────────────────────────────────────────────

/** Checked against an org's login and display name: student clubs, colleges, communities. */
export const GITHUB_NON_COMPANY_NAME_REGEX =
  /\b(?:college|colleges|university|universities|institute of|school|academy|club|clubs|community|communities|student|students|hackathons?|hacktoberfest|gdsc|gdg|dsc|mlsa|society|chapter|meetups?|ieee|acm|e-?cell|fest|bootcamp|course|courses|classroom|assignments?|batch|workshops?|cohort|alumni|hackers|forum|user groups?)\b/i;

/**
 * Squashed club logins ("GDSCmitaoe", "pccoeacm") that word boundaries miss. Ambiguous prefixes
 * ("acm" -> acme, "dsc" -> dscout) are only checked as suffixes; display names catch the rest.
 */
export const GITHUB_NON_COMPANY_LOGIN_REGEX = /^(?:gdsc|gdg|ieee|mlsa|iiit|e-?cell)|(?:acm|ieee|g?dsc|gdg)$/i;

/** Narrower check for org descriptions, where words like "community" are common for real companies. */
export const GITHUB_NON_COMPANY_DESCRIPTION_REGEX =
  /\b(?:college|university|institute|academy|naac|students?|club|chapter|hackathon|gdsc|dsc|ieee|acm)\b/i;

/** Academic domains (.edu, .ac.in, .edu.in) in an org's email or website. */
export const EDUCATION_DOMAIN_REGEX = /\.(?:edu|ac)(?:\.[a-z]{2})?(?:[/:]|$)/i;

// ─── MCA (data.gov.in company master data) ──────────────────────────────────

/** Only companies registered within this many years are imported. */
export const MCA_MAX_COMPANY_AGE_YEARS = 8;

// ─── Cities ─────────────────────────────────────────────────────────────────
// Keys and names are lowercase, with hyphens written as spaces ("pimpri chinchwad").

/** Other spellings of a city: old names and common misspellings seen in listings. */
export const CITY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  bengaluru: ['bangalore', 'banglore', 'bengalore', 'bangaluru', 'bengaluru urban'],
  bangalore: ['bengaluru', 'banglore', 'bengalore'],
  mumbai: ['bombay', 'greater mumbai'],
  delhi: ['new delhi', 'delhi ncr'],
  'navi mumbai': ['new mumbai', 'new bombay'],
  pune: ['poona'],
  'pimpri chinchwad': ['pimpri', 'chinchwad', 'pcmc'],
  'mira bhayandar': ['mira road', 'bhayandar', 'bhayander', 'mira bhayander'],
  'vasai virar': ['vasai', 'virar'],
  'kalyan dombivli': ['kalyan', 'dombivli', 'dombivali'],
  gurugram: ['gurgaon'],
  gurgaon: ['gurugram'],
  chennai: ['madras', 'chennnai'],
  hyderabad: ['hydrabad'],
  kolkata: ['calcutta'],
  thiruvananthapuram: ['trivandrum'],
  kochi: ['cochin'],
  mysuru: ['mysore'],
  mangaluru: ['mangalore'],
  vadodara: ['baroda'],
  puducherry: ['pondicherry'],
  visakhapatnam: ['vizag'],
  prayagraj: ['allahabad'],
  belagavi: ['belgaum'],
  hubballi: ['hubli'],
  kozhikode: ['calicut'],
  tiruchirappalli: ['trichy'],
  'chhatrapati sambhajinagar': ['aurangabad'],
  ahilyanagar: ['ahmednagar'],
};

/**
 * Satellite cities and townships that count as part of a city for a job search: discovering
 * "Pune" keeps Pimpri-Chinchwad companies, "Hyderabad" keeps Secunderabad, and so on. Each company
 * still records its real locality. Saving a satellite as its own city (`city:add`) takes it out
 * of the parent. Cities not listed here simply mean themselves.
 */
export const METRO_AREAS: Readonly<Record<string, readonly string[]>> = {
  pune: ['pimpri chinchwad', 'pimpri', 'chinchwad', 'pcmc', 'hinjawadi', 'hinjewadi'],
  hyderabad: ['secunderabad', 'cyberabad'],
  kolkata: ['bidhannagar', 'salt lake', 'new town', 'rajarhat', 'howrah'],
  chandigarh: ['mohali', 'sas nagar', 'panchkula', 'zirakpur'],
  kochi: ['ernakulam', 'kakkanad', 'thrikkakara', 'infopark'],
  ahmedabad: ['gandhinagar', 'gift city'],
  noida: ['greater noida'],
  gurugram: ['manesar'],
  'navi mumbai': ['kharghar', 'ulwe', 'kamothe', 'kalamboli', 'new panvel', 'taloja'],
};

/**
 * Cities and large towns a listing's locality is compared against (besides your saved cities).
 * A listing whose locality *is* one of these, and not the city being discovered or part of its
 * metro area, is left out: a "Thane" listing found while searching around Mumbai. Neighbourhoods
 * aren't listed on purpose; those are kept when they're inside or right next to the city.
 */
export const KNOWN_CITY_NAMES: readonly string[] = [
  // Maharashtra
  'mumbai', 'navi mumbai', 'thane', 'kalyan dombivli', 'ulhasnagar', 'bhiwandi', 'ambernath', 'badlapur', 'panvel',
  'vasai virar', 'mira bhayandar', 'nalasopara', 'palghar', 'boisar', 'karjat', 'khopoli', 'alibag', 'pune',
  'pimpri chinchwad', 'lonavala', 'talegaon', 'chakan', 'baramati', 'nashik', 'nagpur', 'chhatrapati sambhajinagar',
  'kolhapur', 'solapur', 'satara', 'sangli', 'ahilyanagar', 'amravati', 'akola', 'jalgaon', 'dhule', 'nanded',
  'latur', 'ratnagiri', 'wardha', 'chandrapur',
  // Gujarat, Rajasthan, Madhya Pradesh, Chhattisgarh
  'ahmedabad', 'gandhinagar', 'surat', 'vadodara', 'rajkot', 'bhavnagar', 'jamnagar', 'anand', 'vapi', 'navsari',
  'jaipur', 'jodhpur', 'udaipur', 'kota', 'ajmer', 'bikaner', 'indore', 'bhopal', 'gwalior', 'jabalpur', 'ujjain',
  'raipur', 'bhilai',
  // North
  'delhi', 'noida', 'greater noida', 'gurugram', 'ghaziabad', 'faridabad', 'sonipat', 'lucknow', 'kanpur', 'agra',
  'varanasi', 'prayagraj', 'meerut', 'bareilly', 'aligarh', 'gorakhpur', 'chandigarh', 'mohali', 'panchkula',
  'zirakpur', 'ludhiana', 'amritsar', 'jalandhar', 'patiala', 'ambala', 'panipat', 'karnal', 'hisar', 'dehradun',
  'haridwar', 'roorkee', 'shimla', 'jammu', 'srinagar',
  // East and North-East
  'patna', 'ranchi', 'jamshedpur', 'dhanbad', 'kolkata', 'howrah', 'bidhannagar', 'durgapur', 'asansol',
  'siliguri', 'kharagpur', 'bhubaneswar', 'cuttack', 'rourkela', 'guwahati',
  // South
  'hyderabad', 'secunderabad', 'warangal', 'visakhapatnam', 'vijayawada', 'guntur', 'tirupati', 'nellore',
  'kakinada', 'bengaluru', 'mysuru', 'mangaluru', 'hubballi', 'dharwad', 'belagavi', 'davanagere', 'udupi',
  'manipal', 'chennai', 'coimbatore', 'madurai', 'tiruchirappalli', 'salem', 'tiruppur', 'vellore', 'hosur',
  'tirunelveli', 'erode', 'puducherry', 'kochi', 'thiruvananthapuram', 'kozhikode', 'thrissur', 'kollam',
  'kannur', 'kottayam', 'palakkad', 'panaji', 'margao', 'vasco da gama',
];

/**
 * Places just outside a city's official limits whose listing names only a neighbourhood
 * (Electronic City near Bengaluru, Siruseri near Chennai) are kept within this distance.
 */
export const CITY_FRINGE_KM = 5;

// ─── Scoring (enrichment) ───────────────────────────────────────────────────
// Matched case-insensitively over the company's homepage, services/technology, about and careers
// pages. Several tech names are ordinary English words ("go", "express", "spring", "mean", "node"),
// so those only count in an unambiguous form ("Node.js", "Express.js", "Spring Boot", "MEAN stack",
// or "Go" inside a list like "Node.js, Go, Python").

/** +2 when the careers page mentions any of these. */
export const INTERNSHIP_REGEX = /\b(?:interns?|internships?|trainees?|freshers?)\b/i;

/**
 * Signs of a training institute or course seller rather than an employer. Their sites list every
 * stack they teach plus "internship" programmes, so they'd otherwise score as perfect fits.
 * The penalty applies when at least TRAINING_MIN_SIGNALS different ones match.
 */
export const TRAINING_TERMS: readonly Term[] = [
  term('Courses', /\b(?:our|it|online|training|certification|professional|short[\s-]term)\s+courses?\b|\bcourses?\s+(?:offered|fees?|duration)\b/i),
  term('Job-oriented programmes', /\bjob[\s-](?:oriented|ready|guarantee[ds]?)\b/i),
  term('Placement promises', /\b(?:100\s?%|guaranteed)\s+(?:job|placement)s?\b|\bplacement\s+(?:assistance|support|guarantee|record|cell)\b|\bjob\s+assistance\b/i),
  term('Batches and admissions', /\b(?:new|next|upcoming|weekend|weekday)\s+batch(?:es)?\b|\bbatch\s+starts?\b|\badmissions?\s+open\b|\benrol(?:l)?\s+now\b|\bdemo\s+class(?:es)?\b/i),
  term('Training institute', /\b(?:training|coaching|computer|it|software)\s+(?:institute|academy)\b/i),
  term('Hiring partners', /\bhiring\s+partners\b|\bstudents?\s+placed\b/i),
  term('Trainers', /\b(?:our|expert|certified|industry)\s+trainers?\b|\btrainer['’]?s?\s+profile\b/i),
  term('Diplomas and certificates', /\b(?:diploma|certificate|certification)\s+(?:in|programs?|programmes?|courses?)\b/i),
];

export const TRAINING_MIN_SIGNALS = 2;

/** Links to crawl beyond the homepage (matched on URL path and link text), most useful first. */
export const CRAWL_PAGE_PATTERNS: ReadonlyArray<{ kind: 'careers' | 'services' | 'technologies' | 'about' | 'team' | 'contact'; pattern: RegExp }> = [
  { kind: 'careers', pattern: /career|jobs?\b|join[-\s]?us|work[-\s]?with[-\s]?us|hiring|openings|vacanc|internship/i },
  { kind: 'services', pattern: /services?|solutions|what[-\s]?we[-\s]?do|expertise|capabilit/i },
  { kind: 'technologies', pattern: /technolog|tech[-\s]?stack|tools/i },
  { kind: 'about', pattern: /about|who[-\s]?we[-\s]?are|company|our[-\s]?story/i },
  { kind: 'team', pattern: /\bteam\b|leadership|founders?|people/i },
  { kind: 'contact', pattern: /contact|reach[-\s]?us|get[-\s]?in[-\s]?touch|enquir/i },
];

/** Email local parts that reach hiring (MEDIUM confidence). */
export const HIRING_MAILBOXES: readonly string[] = [
  'hr', 'hrd', 'hrteam', 'careers', 'career', 'jobs', 'job', 'recruit', 'recruitment', 'recruiter', 'recruiting',
  'recruiters', 'talent', 'hiring', 'people', 'internship', 'internships', 'intern', 'interns', 'apply', 'resume',
  'resumes', 'cv', 'placement', 'placements', 'joinus', 'join', 'humanresource', 'humanresources', 'opportunities',
  'carrers', 'carriers', 'hireme',
];

/** Email local parts that reach a decision maker directly (HIGH confidence, like a named founder). */
export const LEADER_MAILBOXES: Readonly<Record<string, string>> = {
  ceo: 'CEO',
  cto: 'CTO',
  founder: 'Founder',
  founders: 'Founders',
  cofounder: 'Co-founder',
  cofounders: 'Co-founders',
  director: 'Director',
  md: 'Managing Director',
  owner: 'Owner',
  chairman: 'Chairman',
  president: 'President',
};

/** Places: a branch's mailbox, not a person ("mumbai@", "usa@"). */
export const PLACE_MAILBOXES: readonly string[] = [
  'mumbai', 'delhi', 'bangalore', 'banglore', 'bengaluru', 'kolkata', 'hyderabad', 'pune', 'chennai', 'noida',
  'gurgaon', 'gurugram', 'mysuru', 'mysore', 'ranchi', 'ahmedabad', 'jaipur', 'indore', 'kochi', 'australia', 'canada',
  'denmark', 'europe', 'finland', 'ireland', 'malaysia', 'mexico', 'singapore', 'dubai', 'uae', 'usa', 'uk', 'us',
  'swiss', 'germany', 'london', 'redmond',
];

/** Generic mailboxes (LOW confidence). */
export const GENERIC_MAILBOXES: readonly string[] = [
  'info', 'contact', 'contactus', 'hello', 'hi', 'hey', 'support', 'sales', 'admin', 'enquiry', 'enquiries',
  'inquiry', 'inquiries', 'office', 'mail', 'email', 'team', 'help', 'business', 'marketing', 'accounts',
  'account', 'billing', 'service', 'services', 'connect', 'query', 'queries', 'biz', 'general', 'webmaster',
  'web', 'website', 'feedback', 'partners', 'partnerships', 'media', 'press', 'legal', 'privacy', 'abuse',
  // Department/role words that look like names to a naive check ("seo@", "experts@")
  'seo', 'smm', 'digital', 'design', 'designs', 'creative', 'studio', 'dev', 'devs', 'developer', 'developers',
  'development', 'tech', 'techsupport', 'it', 'ops', 'operations', 'project', 'projects', 'solutions', 'solution',
  'consulting', 'consult', 'quote', 'quotes', 'order', 'orders', 'care', 'customercare', 'customer', 'customers',
  'client', 'clients', 'partner', 'reach', 'talk', 'letstalk', 'getintouch', 'expert', 'experts', 'work', 'works',
  'hire', 'training', 'academy', 'education', 'events', 'event', 'social', 'content', 'growth', 'success',
  'reception', 'frontdesk', 'desk', 'mailbox', 'inbox', 'request', 'requests', 'corporate', 'official',
  'grow', 'learn', 'learning', 'course', 'courses', 'admission', 'admissions', 'enroll', 'enrol', 'student',
  'students', 'demo', 'app', 'apps', 'data', 'cloud', 'lab', 'labs', 'product', 'products', 'research', 'finance',
  'payment', 'payments', 'invoice', 'purchase', 'procurement', 'vendor', 'store', 'shop', 'booking', 'news',
  'newsletter', 'community', 'investor', 'investors', 'compliance', 'grievance', 'security', 'qa', 'testing',
  'bd', 'bdm', 'presales', 'export', 'exports', 'online', 'enquire', 'ask', 'chat', 'call', 'start', 'build',
  'create', 'idea', 'ideas', 'global', 'india', 'world', 'group', 'helpdesk', 'servicedesk', 'hosting', 'server',
  'domains', 'erp', 'crm', 'accounting', 'tally', 'gst', 'tax', 'audit', 'welcome', 'namaste', 'greetings',
  'manager', 'head', 'cell', 'dept', 'department', 'ict', 'resource', 'resources', 'live', 'golive',
  'access', 'beta', 'waitlist', 'api', 'platform',
  // Office acronyms that pass as three-letter names ("Hi Pmo,")
  'pmo', 'noc', 'soc', 'cfo', 'tpo', 'dpo', 'dba', 'apac',
  // Seen as "named people" in real data: invitations, departments, typos of the usual mailboxes
  'reachus', 'reachout', 'askus', 'talktous', 'writetous', 'connectus', 'connecttous', 'contacus', 'contect', 'enquries',
  'suport', 'suppor', 'nfo', 'sayhello', 'feelfree', 'findus', 'teamup', 'letsbuild', 'wecare', 'mysupport', 'hola',
  'pranaam', 'collab', 'collaboration', 'collaborations', 'partnership', 'alliance', 'alliances', 'communication',
  'communications', 'advertise', 'advertising', 'advisory', 'advocacy', 'alumni', 'assist', 'assistance', 'assessment',
  'blog', 'blogs', 'buzz', 'cancellation', 'cancellations', 'refund', 'refunds', 'returns', 'channel', 'charge',
  'copyright', 'dataprotection', 'delight', 'editor', 'ethics', 'engage', 'express', 'guestpost', 'humans', 'industry',
  'infra', 'innovate', 'integrations', 'interact', 'international', 'launch', 'leads', 'licensing', 'notify',
  'nodalofficer', 'onboard', 'onboarding', 'ping', 'posh', 'promotion', 'promotions', 'relations', 'resellers',
  'response', 'saas', 'secure', 'tag', 'tenders', 'tendors', 'tester', 'topup', 'trust', 'verification',
  'everification', 'sale', 'coffee', 'accommodation', 'accommodations', 'administration', 'administrations',
  'administrator', 'eval', 'future', 'again', 'alive', 'comms', 'gov', 'govt', 'government', 'odr', 'bewithus',
  'withus', 'workwithus', 'pr', 'ir', 'cs', 'cx', 'ombudsman', 'nodal', 'escalation', 'escalations', 'complaints',
  'complaint', 'disputes', 'dispute', 'whistleblower', 'secretarial', 'cscare',
  ...PLACE_MAILBOXES,
];

/**
 * Words on pages that end up as somebody's name: "Our Story", "Follow Us", "LinkedIn Profile". Nobody has one in their
 * name, and neither the mailbox words above ("Acme Team", "Customer Support"), so one is enough to greet with "Hi there,".
 */
export const PAGE_WORDS: readonly string[] = [
  'our', 'we', 'us', 'your', 'who', 'what', 'whats', 'why', 'where', 'when', 'which', 'about',
  'follow', 'view', 'visit', 'explore', 'discover', 'download', 'click', 'subscribe', 'submit', 'select', 'choose', 'find', 'check', 'get', 'know',
  'load', 'show', 'stay', 'keep', 'search', 'browse', 'compare', 'continue', 'register', 'login', 'logout', 'signin', 'signup', 'touch', 'open',
  'useful', 'popular', 'latest', 'recent', 'featured', 'related', 'upcoming', 'current', 'additional', 'available', 'connected', 'updated', 'trusted', 'certified',
  'links', 'linked', 'linkedin', 'facebook', 'instagram', 'twitter', 'youtube', 'whatsapp', 'google', 'profile', 'homepage', 'menu', 'sitemap',
  'stories', 'vision', 'mission', 'values', 'history', 'journey', 'culture', 'approach', 'process', 'overview', 'introduction', 'expertise', 'experience',
  'excellence', 'innovation', 'recognition', 'award', 'achievement', 'testimonial', 'review', 'portfolio', 'gallery', 'study', 'studies', 'guide', 'article', 'posts',
  'update', 'result', 'statement', 'feature', 'benefit', 'pricing', 'prices', 'category', 'categories', 'industries', 'marketplace', 'label', 'estate', 'network',
  'details', 'faq', 'policy', 'policies', 'terms', 'conditions', 'cookie', 'brochure', 'document', 'message', 'comment', 'number', 'address', 'location', 'map',
  'hours', 'years', 'working', 'openings', 'positions', 'vacancy', 'vacancies', 'employee', 'candidate', 'staff', 'staffing', 'workforce', 'leadership', 'management',
  'committee', 'headquarters', 'chief', 'vice',
];

/**
 * Page and mailbox words that are names as well: Rahul More, Asha Sale. They only count when every word of the name is one
 * of these: "Read More", "Home Page".
 */
export const PAGE_WORDS_AND_NAMES: readonly string[] = [
  'read', 'more', 'see', 'story', 'page', 'home', 'link', 'price', 'case', 'post', 'key', 'quick', 'best', 'top', 'back', 'next', 'new', 'you', 'the', 'all', 'here',
  'now', 'to', 'of', 'in', 'on', 'and', 'for', 'day', 'phone', 'branch', 'promise', 'share',
  'head', 'sale', 'care', 'press', 'cloud', 'buzz', 'call', 'work', 'trust', 'india',
];

/**
 * Mailbox words with up to three letters stuck on ("salesva", "infoin", "careersx"), read as a person's
 * name otherwise. Only words no common first name starts with (so not "hire": Hiren).
 */
export const MAILBOX_PREFIX_REGEX =
  /^(?:sales|info|support|admin|contact|hello|enquiry|enquiries|inquiry|office|careers?|jobs|hiring|marketing|accounts|billing|service|recruit(?:ment)?)[a-z]{1,3}$/;

/**
 * Words that mark an email local part as a business name rather than a person ("acme.infotech@gmail.com").
 * Matched anywhere in the local part, so nothing here may occur inside common first names: "it" (Amit,
 * Rohit), "hub" (Shubham), "net" (Janet) and "lab" (Gulab) are only caught as whole words, via the mailbox lists.
 */
export const BUSINESS_WORDS_REGEX =
  /solution|tech|info|digital|web|soft|system|service|india|global|group|studio|media|consult|enterprise|agency|creative|design|develop|corp|pvt|ltd|llp|company|official|works|world/i;

/**
 * Points per scoring rule (see services/scorer.ts). Tune these, and MIN_SCORE in .env, to taste, then
 * apply them to companies already scored with `npm run enrich -- --recalculate` (no sites are re-read).
 */
export const SCORE_POINTS = {
  backendTech: 3,
  appDevelopment: 1,
  internshipsMentioned: 2,
  namedEmail: 2,
  cmsOnly: -3,
  marketingOnly: -2,
  // Light: at small companies info@ often lands with the founder, and LinkedIn is another way in.
  onlyGenericEmails: -1,
  trainingInstitute: -5,
  // Startups building their own product (YC): enough to qualify on their own, since their sites talk about
  // the product, not the stack, and list only generic emails. The AI check can still take 4 off.
  productCompany: 6,
  // The same for any company selling its own product: the AI check names the product, and its site backs
  // that up (pricing, sign-up, docs, an app of its own... more than agency signs; config/product.ts).
  ownProduct: 6,
  // The local model's read of the website (services/fitCheck.ts); only when Ollama is running.
  aiBuildsSoftware: 1,
  aiNotSoftwareCompany: -4,
  // On EXCLUDED_COMPANY_DOMAINS, but stored before it was listed there: out of the queue, not out of sight.
  largeEmployer: -10,
  // A company you added yourself ("Add a company"): it qualifies whatever its site says, and the penalties
  // don't apply to it (withPickItem in services/scorer.ts).
  addedByYou: 10,
} as const;

/** Rules a field sets the points of itself, for telling its companies apart (Field.targeting.points). */
export const TARGETING_RULES = ['clientWork', 'hiringNow', 'matchingOpening', 'funded'] as const;
export type TargetingRule = (typeof TARGETING_RULES)[number];

export type ScoreRule = keyof typeof SCORE_POINTS | TargetingRule;

/** How each rule reads in "Why this score". Stored with each breakdown item, so keep existing wording. */
export const SCORE_RULE_LABELS: Readonly<Record<ScoreRule, string>> = {
  backendTech: 'Backend tech',
  appDevelopment: 'App/product development',
  internshipsMentioned: 'Careers page mentions interns/freshers',
  namedEmail: 'Named or leader email',
  cmsOnly: 'Only CMS/site builders',
  marketingOnly: 'Marketing/SEO without development',
  onlyGenericEmails: 'Only generic or guessed emails',
  trainingInstitute: 'Training institute or course seller',
  productCompany: 'Product company (YC startup)',
  ownProduct: 'Sells its own product',
  aiBuildsSoftware: 'AI check: builds software',
  aiNotSoftwareCompany: 'AI check: not a software company',
  largeEmployer: 'Large employer: apply on their careers page instead',
  addedByYou: 'Added by you',
  clientWork: 'Works for clients',
  hiringNow: 'Hiring now',
  matchingOpening: 'Has an opening for you',
  funded: 'Backed by investors',
};

/** Rules about the contacts found, not the company. The fit score (Company.fitScore) leaves them out. */
export const CONTACT_RULES: readonly ScoreRule[] = ['namedEmail', 'onlyGenericEmails'];

/**
 * Hunter is only queried for companies that lack a named contact and would score at least this with one
 * (it has 25 free searches a month).
 */
export const HUNTER_MIN_SCORE = 7;
