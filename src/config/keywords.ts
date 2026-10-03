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
