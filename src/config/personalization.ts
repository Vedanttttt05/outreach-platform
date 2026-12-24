// Opening-line rules for `npm run personalize`. Edit freely; the logic lives in services/personalizer.ts.

/**
 * The opening line. The model only writes {{work}}, what the company builds ("builds ERP software for
 * manufacturers"), so the sentence always reads like you wrote it; {{company}} is the short company name.
 */
export const OPENING_LINE = 'I saw that {{company}} {{work}}.';

/** Hard limits for a whole opening line, including hand-written ones. */
export const MAX_LINE_WORDS = 25;
export const MIN_LINE_WORDS = 6;

/** Limits for the model's {{work}} phrase. */
export const MAX_WORK_WORDS = 12;
export const MIN_WORK_WORDS = 3;

/** Homepage text sent to the model (the spec's 2000-character budget). */
export const PROMPT_HOMEPAGE_CHARS = 2_000;

/** Brochure words: a {{work}} phrase using one is rejected (the model gets one retry). */
export const WORK_BANNED_PATTERNS: readonly RegExp[] = [
  /\bsolutions?\b/i, /\bservices?\b/i, /\bvarious\b/i, /\bdiverse\b/i, /\brange\b/i, /\bincluding\b/i, /\bsuch as\b/i,
  /\butili[sz]/i, /\bexpertise\b/i, /\btailored\b/i, /\bhigh[\s-]performance\b/i, /\bglobal\b/i, /\bcustomi[sz]ed\b/i,
  /\b[\w.]+-(?:driven|enabled|powered|centric|first)\b/i,
];

/** Phrases that get a generated line rejected. */
export const BANNED_PATTERNS: readonly RegExp[] = [
  // The spec's explicit bans and generic openers
  /\bcame across\b/i, /\bhope (?:this|you)\b/i, /\bfinds you well\b/i, /\breaching out\b/i, /\bmy name\b/i, /\bdear\b/i,
  // Flattery
  /\bimpress(?:ive|ed)\b/i, /\bamazing\b/i, /\bawesome\b/i, /\bincredible\b/i, /\bfantastic\b/i, /\bgreat (?:work|job)\b/i,
  /\blov(?:e|ed|ing)\b/i, /\badmir/i, /\binspir/i, /\bremarkable\b/i, /\boutstanding\b/i, /\bexcellent\b/i, /\bkudos\b/i,
  /\bexcit/i, /\bthrilled\b/i, /\bpassion/i,
  // Buzzwords
  /\binnovati/i, /\bcutting[\s-]edge\b/i, /\bstate[\s-]of[\s-]the[\s-]art\b/i, /\bworld[\s-]class\b/i,
  /\bbest[\s-]in[\s-]class\b/i, /\btop[\s-]notch\b/i, /\bnext[\s-]gen/i, /\bleverag/i, /\bsynerg/i, /\bseamless/i,
  /\bgame[\s-]chang/i, /\brevolutioni[sz]/i, /\btransformative\b/i, /\bempower/i, /\bunparalleled\b/i, /\bholistic\b/i,
  /\brobust\b/i,
  // The sender and the ask (the rest of the template covers those)
  /\bintern(?:s|ship|ships)?\b/i, /\bresume\b/i, /\bas a student\b/i, /\bI am a\b/i, /\bI'm a\b/i,
];

/** Words that don't make a line specific on their own. */
export const GENERIC_LINE_WORDS: readonly string[] = [
  'noticed', 'notice', 'saw', 'seen', 'see', 'that', 'this', 'with', 'their', 'your', 'they', 'them', 'from',
  'company', 'companies', 'business', 'businesses', 'team', 'teams', 'firm', 'agency', 'work', 'works', 'working',
  'build', 'builds', 'building', 'built', 'develop', 'develops', 'developing', 'development', 'developer',
  'developers', 'create', 'creates', 'creating', 'make', 'makes', 'making', 'provide', 'provides', 'providing',
  'offer', 'offers', 'offering', 'deliver', 'delivers', 'delivering', 'focus', 'focuses', 'focused', 'help', 'helps',
  'helping', 'software', 'solution', 'solutions', 'service', 'services', 'technology', 'technologies', 'tech',
  'digital', 'product', 'products', 'project', 'projects', 'client', 'clients', 'customer', 'customers', 'platform',
  'platforms', 'application', 'applications', 'apps', 'website', 'websites', 'system', 'systems', 'custom',
  'based', 'like', 'such', 'including', 'various', 'range', 'different', 'industries', 'industry', 'across',
  'modern', 'quality', 'years', 'experience', 'india', 'indian', 'other', 'also', 'more', 'most', 'into', 'over',
  'only', 'well', 'very', 'just', 'what', 'which', 'where', 'when', 'here', 'there', 'about', 'around',
  // Plain English filler
  'using', 'used', 'uses', 'have', 'been', 'were', 'will', 'would', 'could', 'should', 'some', 'many', 'much',
  'each', 'every', 'both', 'than', 'then', 'these', 'those', 'while', 'within', 'without', 'through', 'along',
  'among', 'between', 'under', 'after', 'before', 'during', 'since', 'still', 'even', 'always', 'often', 'mainly',
  'mostly', 'primarily', 'especially', 'currently', 'recently', 'already', 'specialize', 'specializes',
  'specialise', 'specialises', 'specializing', 'specialising', 'specialized', 'specialised', 'runs', 'running',
  'looks', 'seems', 'known', 'things', 'kind', 'kinds', 'type', 'types', 'wide', 'full', 'latest', 'next',
  'first', 'best', 'good', 'better', 'small', 'large', 'local', 'online', 'simple', 'easy', 'fast', 'smart',
  'real', 'high', 'needs', 'need', 'requirements', 'goals', 'growth', 'value', 'scale', 'scalable', 'efficient',
  'reliable', 'secure', 'end-to-end', 'world', 'global', 'support', 'supports', 'tools', 'tool', 'features',
];

/** Names made of ordinary words, which keep their capitals (services/sentenceCase.ts). */
export const NAMES_WITH_ORDINARY_WORDS: readonly RegExp[] = [
  /\bReact Native\b/, /\bRuby on Rails\b/, /\bSpring Boot\b/, /\bSQL Server\b/, /\bActive Directory\b/, /\bVisual Studio\b/,
  /\b(?:App|Play) Store\b/, /\b(?:Face|Touch) ID\b/, /\bUnreal Engine\b/, /\bAfter Effects\b/, /\bCreative Cloud\b/,
  /\bIndustry \d/, /\bSign Language\b/, /\bSustainable Development Goals\b/, /\bMinistry of [A-Z]\w+/,
  /\bGoogle (?:Ads|Analytics|Business Profiles?|Calendar|Chat|Classroom|Cloud Platform|Cloud|Docs|Drive|Forms|Maps|Meet|My Business|Pay|Photos|Play|Search Console|Sheets|Tag Manager|Workspace)\b/,
  /\b(?:Microsoft|MS) (?:Access|Edge|Office|Project|Teams|Word)\b/, /\bWindows and Office\b/, /\bOffice \d+\b/, /\bAzure AI Search\b/,
  /\bBusiness (?:Central|One)\b/, /\bPower (?:Apps?|Automate|BI|Pages|Platform)\b/,
  /\bAmazon (?:Ads|Marketplace|Pay|Web Services)\b/, /\bApple (?:Maps|Music|Pay|Watch)\b/, /\bWhatsApp Business\b/,
  /\b(?:Meta|Facebook|Instagram|LinkedIn) (?:Ads|Marketplace|Shops?)\b/,
  /\bAdobe Commerce\b/, /\bOracle Cloud\b/, /\b(?:Commerce|Experience|Marketing|Sales|Service) Cloud\b/,
  /\bZoho (?:Analytics|Books|Campaigns|Commerce|Creator|Desk|Forms|Inventory|Invoice|Mail|Payroll|People|Projects|Recruit|Sign|Social)\b/,
];

/** Ordinary words that belong to the name before them: "Axis Bank", "Anna University". */
export const LAST_WORDS_OF_NAMES: ReadonlySet<string> = new Set([
  'Academy', 'Airport', 'Bank', 'College', 'Foundation', 'Group', 'Hospital', 'Institute', 'School', 'University',
]);

/**
 * {{projectLine}}: one of your work samples (Setup page), picked per company. {{pitch}} is the sample's sentence (starting with a
 * capital) with its link. {{tech}} never names what that sentence names already.
 */
export const PROJECT_LINE = {
  /** {{tech}}: tools you both use. */
  sharedTech: 'Like you, I work with {{tech}}. {{pitch}}.',
  /** {{topic}}: the company's main business (services/mainBusiness.ts), when the sample is about it too. */
  topic: '{{pitch}}, which is close to your {{topic}} work.',
  /** The same, when the topic's words are in the sample's sentence already ("a trading platform ... your algo trading work"). */
  sameWords: '{{pitch}}, which is close to what you do.',
  /** Nothing in common: {{tech}} is what you use most. */
  projectTech: 'Most of my work is in {{tech}}. {{pitch}}.',
};

/** Stacks named by their acronym, and the tech they stand for. */
export const STACK_PARTS: Readonly<Record<string, readonly string[]>> = {
  MERN: ['MongoDB', 'Express.js', 'React', 'Node.js'],
  'MEAN stack': ['MongoDB', 'Express.js', 'Angular', 'Node.js'],
};

/** Other spellings of the same tech (after lowercasing and removing punctuation). */
export const PROJECT_TECH_ALIASES: Readonly<Record<string, string>> = {
  node: 'nodejs',
  express: 'expressjs',
  nest: 'nestjs',
  postgres: 'postgresql',
  psql: 'postgresql',
  mongo: 'mongodb',
  golang: 'go',
  dotnet: 'net',
  aspnet: 'net',
  aspnetcore: 'net',
  phpdevelopment: 'php',
  rails: 'rubyonrails',
  ror: 'rubyonrails',
  rest: 'restapi',
  restapis: 'restapi',
  restful: 'restapi',
  restfulapi: 'restapi',
  restfulapis: 'restapi',
  microservice: 'microservices',
  fullstack: 'fullstack',
  reactjs: 'react',
  springboot: 'springboot',
  spring: 'springboot',
  k8s: 'kubernetes',
};

