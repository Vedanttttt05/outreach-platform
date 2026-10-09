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

/** How {{work}} may start ("helps" only as "helps clinics manage billing"). */
export const WORK_VERBS: readonly string[] = ['builds', 'makes', 'develops', 'creates', 'designs', 'runs', 'automates', 'helps', 'works on'];

/** Homepage text sent to the model (the spec's 2000-character budget). */
export const PROMPT_HOMEPAGE_CHARS = 2_000;

/**
 * Example answers in the prompt. Small models copy them, so their words ("clinics", "manufacturers")
 * are only accepted when the company's own site uses them too.
 */
export const WORK_EXAMPLES: readonly string[] = [
  'builds project portfolio management software for PMOs',
  'makes billing software for clinics',
  'builds React Native apps with Node.js backends',
  'develops ERP software for manufacturers',
  'helps clinics manage appointments and billing',
];

export const SYSTEM_PROMPT = `You help a computer engineering student write a short, plain email to a software company.
From the facts given, say what the company builds, as the end of the sentence "I saw that <company> ...".
Reply with that phrase only: start with the verb, and don't repeat "I saw that" or the company name.
Good answers for other companies (never copy them):
${WORK_EXAMPLES.join('\n')}
Rules:
- Start with builds, makes, develops or runs. Use helps only as "helps <customers> <do something>", never "helps build".
- 4 to ${MAX_WORK_WORDS} words about one thing: the main product, or the kind of software and who it is for.
- At most two technologies, only if they are central to the company.
- Words a developer would use in conversation. Never use: solutions, services, various, range, including, such as, utilize, leverage, high-performance, innovative, cutting-edge, tailored, seamless, global, expertise. Say AI plainly, never AI-powered, AI-driven or AI-enabled.
- No "you", "your", "we", "our", "their" or "I".`;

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

/**
 * {{work}} when Ollama isn't available or its answers fail validation twice
 * ("I saw that Acme works on Django and Flutter projects."). {{topServiceOrTech}} is the company's
 * most specific detected tech or service.
 */
export const FALLBACK_WORK = 'works on {{topServiceOrTech}} projects';

/** Most specific first; the fallback names the top one or two found on the company's site. */
export const FALLBACK_TOPIC_PRIORITY: readonly string[] = [
  'NestJS', 'Express.js', 'Django', 'FastAPI', 'Flask', 'Spring Boot', 'Laravel', 'Ruby on Rails', '.NET', 'MERN',
  'MEAN stack', 'Node.js', 'Python', 'Go', 'Java', 'C#', 'Flutter', 'React Native', 'Android', 'iOS', 'SaaS',
  'Microservices', 'PostgreSQL', 'MongoDB', 'MySQL', 'REST API', 'Custom software', 'Mobile apps', 'Full stack',
  'Backend',
];

/**
 * {{projectLine}}: one of your projects from templates/projects.json, picked per company.
 * {{tech}} is the tech you share with the company (or your project's tech when none is shared),
 * {{topic}} a project topic found on their site, {{pitch}} the project's pitch (starting with a capital)
 * with its link.
 */
export const PROJECT_LINE = {
  sharedTech: 'Like your team, I work with {{tech}}. {{pitch}}.',
  topic: '{{pitch}}, which is close to your {{topic}} work.',
  projectTech: 'Most of my work is in {{tech}}. {{pitch}}.',
};

/** Tech too general to say "like your team, I work with ..." about; still counts a little when matching. */
export const UNSPECIFIC_TECH: readonly string[] = [
  'Backend', 'Full stack', 'REST API', 'Microservices', 'Custom software', 'Mobile apps', 'SaaS',
];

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

/** How a detected label reads inside "works on ... projects". */
export const FALLBACK_TOPIC_WORDING: Readonly<Record<string, string>> = {
  MERN: 'MERN stack',
  'MEAN stack': 'MEAN stack',
  'Custom software': 'custom software',
  'Mobile apps': 'mobile app',
  'Full stack': 'full-stack',
  Backend: 'backend',
  Microservices: 'microservices',
};
