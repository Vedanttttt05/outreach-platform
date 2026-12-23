/**
 * Editable keyword lists. Everything that decides "is this company relevant?" lives here
 * so tuning targeting never requires touching source/scoring logic.
 */

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── Company names ──────────────────────────────────────────────────────────

/**
 * Company-name fragments typical of small Indian IT / software / web agencies.
 * Matched case-insensitively anywhere in the name ("Acmeinfotech" matches "infotech").
 */
export const COMPANY_NAME_KEYWORDS: readonly string[] = [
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
];

export const COMPANY_NAME_REGEX = new RegExp(COMPANY_NAME_KEYWORDS.map(escapeRegExp).join('|'), 'i');

/**
 * True when the name contains one of COMPANY_NAME_KEYWORDS. Registry-style names
 * ("ACME TECHNOLOGIES PRIVATE LIMITED") are also checked in their short form
 * ("... technologies pvt ltd") so the "... pvt" keywords work for MCA data too.
 */
export function matchesCompanyNameKeywords(name: string): boolean {
  const shortForm = name.replace(/\bprivate\s+(?=limited\b|ltd\b)/gi, 'pvt ');
  return COMPANY_NAME_REGEX.test(name) || COMPANY_NAME_REGEX.test(shortForm);
}

/**
 * Name fragments of places and non-employers that OSM sometimes tags as companies
 * ("Rajiv Gandhi Infotech Park", "A Wing, Technocity", "Turbhe MTNL Telephone Exchange").
 * Matched as whole words, case-insensitively.
 */
const NON_COMPANY_NAME_PATTERNS: readonly string[] = [
  String.raw`(?:it|infotech|info tech|tech|technology|software|knowledge|business)\s*park`,
  String.raw`(?:tech|techno|info|cyber|it)\s*city`,
  String.raw`(?:[a-z]|[ivx]+)[\s-]+wing`,
  String.raw`twin towers?`,
  'sez',
  'campus',
  'swimming pool',
  'parking',
  String.raw`bus (?:stop|stand|depot)`,
  'canteen',
  'hostel',
  String.raw`gate\s*(?:no\.?\s*)?\d+`,
  'store',
  'showroom',
  'telephone exchange',
  'institute',
  'academy',
  'classes',
  'coaching',
  'school',
  // Hardware shops and repair counters, often listed as "IT services"
  'repair',
  'laptops?',
  'computers',
  'mobiles',
  String.raw`(?:service|relationship) cent(?:er|re)`,
  'customer care',
  String.raw`(?:internet|cyber) cafe`,
  'insurance',
];

export const NON_COMPANY_NAME_REGEX = new RegExp(`\\b(?:${NON_COMPANY_NAME_PATTERNS.join('|')})\\b`, 'i');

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

/** Elements with office=<one of these> are included even if the name doesn't match. */
export const OSM_OFFICE_VALUES: readonly string[] = ['it', 'company', 'software', 'telecommunication'];
export const OSM_CRAFT_VALUES: readonly string[] = ['software'];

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

/** Places whose primary category is one of these are kept whatever their name. */
export const OVERTURE_CATEGORIES: readonly string[] = [
  'software_development',
  'information_technology_company',
  'web_designer',
  'it_consultant',
  'it_service_and_computer_repair',
];

/**
 * Keyword-named places ("Acme Infotech") in other categories are kept only when they're an
 * office or service business, not a computer shop, coaching class or event planner.
 */
export const OVERTURE_OFFICE_BASIC_CATEGORIES: readonly string[] = [
  'technical_service',
  'corporate_or_business_office',
  'professional_service',
  'b2b_office_and_professional_service',
  'b2b_service',
  'b2b_science_and_technology_service',
  'design_service',
];

/** Overture's 0-1 confidence that a place exists; near-zero scores are mostly stale listings. */
export const OVERTURE_MIN_CONFIDENCE = 0.1;

// ─── Geoapify ───────────────────────────────────────────────────────────────

/** Billed per result (1 credit / 20 places), so keep this list focused. */
export const GEOAPIFY_CATEGORIES: readonly string[] = [
  'office.it',
  'office.company',
  'office.telecommunication',
  'office.consulting',
  'building.office',
  'building.commercial',
];

/** Like OSM_OFFICE_VALUES: places in these categories are kept whatever their name. */
export const GEOAPIFY_COMPANY_CATEGORIES: readonly string[] = ['office.it', 'office.company', 'office.telecommunication'];

// ─── Foursquare ─────────────────────────────────────────────────────────────

export const FOURSQUARE_QUERIES: readonly string[] = [
  'software company',
  'web development',
  'IT services',
  'app development',
];

/** Category IDs from Foursquare's 2025 taxonomy, searched within the city radius (chains excluded). */
export const FOURSQUARE_CATEGORY_IDS: Readonly<Record<string, string>> = {
  'Software Company': '63be6904847c3692a84b9b91',
  'IT Service': '52f2ab2ebcbc57f1066b8b36',
  'Technology Business': '63be6904847c3692a84b9b90',
  'Tech Startup': '4bf58dd8d48988d125941735',
  'Website Designer': '63be6904847c3692a84b9b92',
};

/** A result is kept if its name matches the keywords or one of its categories matches this. */
export const FOURSQUARE_RELEVANT_CATEGORY_REGEX =
  /software|technology business|tech startup|it services?|information technology|web(?:site)? (?:design|develop)|app develop|computer programming/i;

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

export interface Term {
  /** Shown in the UI and stored in Company.matchedKeywords. */
  label: string;
  pattern: RegExp;
}

const term = (label: string, pattern: RegExp): Term => ({ label, pattern });

/** +3 when any is found. */
export const BACKEND_TERMS: readonly Term[] = [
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

/** +1 when any is found. */
export const APP_TERMS: readonly Term[] = [
  term('Mobile apps', /\bmobile\s+app(?:lication)?s?\b/i),
  term('Android', /\bandroid\b/i),
  term('iOS', /\bios\b/i),
  term('Flutter', /\bflutter\b/i),
  term('React Native', /\breact[\s-]?native\b/i),
  term('SaaS', /\bsaas\b/i),
  term('Custom software', /\bcustom\s+software\b/i),
];

/** +2 when the careers page mentions any of these. */
export const INTERNSHIP_REGEX = /\b(?:interns?|internships?|trainees?|freshers?)\b/i;

/** -3 when these are the only technologies mentioned (no backend term). */
export const CMS_TERMS: readonly Term[] = [
  term('WordPress', /\bword\s?press\b/i),
  term('Shopify', /\bshopify\b/i),
  term('Wix', /\bwix\b/i),
  term('Webflow', /\bwebflow\b/i),
  term('Squarespace', /\bsquarespace\b/i),
  term('Elementor', /\belementor\b/i),
  term('WooCommerce', /\bwoo\s?commerce\b/i),
];

/** -2 when the company offers these but no development services and no backend tech. */
export const MARKETING_TERMS: readonly Term[] = [
  term('Digital marketing', /\bdigital\s+marketing\b/i),
  term('SEO', /\bseo\b|\bsearch\s+engine\s+optimi[sz]ation\b/i),
  term('Social media marketing', /\bsocial\s+media\s+(?:marketing|management|optimi[sz]ation)\b|\bsmm\b/i),
  term('PPC', /\bppc\b|\bpay[\s-]per[\s-]click\b|\bgoogle\s+ads\b/i),
  term('Content marketing', /\bcontent\s+marketing\b/i),
];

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

/** Development services; their presence cancels the marketing-only penalty. */
export const DEV_SERVICE_TERMS: readonly Term[] = [
  term('Web development', /\bweb(?:site)?\s+(?:app(?:lication)?\s+)?development\b/i),
  term('Software development', /\bsoftware\s+development\b/i),
  term('App development', /\b(?:mobile\s+)?app(?:lication)?\s+development\b/i),
  term('Product development', /\bproduct\s+(?:development|engineering)\b/i),
  term('Web applications', /\bweb\s+app(?:lication)?s\b/i),
  term('API development', /\bapi\s+(?:development|integration)\b/i),
  term('ERP/CRM development', /\b(?:erp|crm)\s+(?:development|software|solutions?)\b/i),
];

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
  // Places: a branch's mailbox, not a person ("mumbai@", "usa@")
  'mumbai', 'delhi', 'bangalore', 'banglore', 'bengaluru', 'kolkata', 'hyderabad', 'pune', 'chennai', 'noida',
  'gurgaon', 'gurugram', 'mysuru', 'mysore', 'ranchi', 'ahmedabad', 'jaipur', 'indore', 'kochi', 'australia', 'canada',
  'denmark', 'europe', 'finland', 'ireland', 'malaysia', 'mexico', 'singapore', 'dubai', 'uae', 'usa', 'uk', 'us',
  'swiss', 'germany', 'london', 'redmond',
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

export type ScoreRule = keyof typeof SCORE_POINTS;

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
};

/** Rules about the contacts found, not the company. The fit score (Company.fitScore) leaves them out. */
export const CONTACT_RULES: readonly ScoreRule[] = ['namedEmail', 'onlyGenericEmails'];

/**
 * Hunter is only queried for companies that lack a named contact and would score at least this with one
 * (it has 25 free searches a month).
 */
export const HUNTER_MIN_SCORE = 7;
