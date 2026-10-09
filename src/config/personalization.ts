// Opening-line rules for `npm run personalize`. Edit freely; the logic lives in services/personalizer.ts.

/** Hard limits for a generated opening line. */
export const MAX_LINE_WORDS = 25;
export const MIN_LINE_WORDS = 6;

/** Homepage text sent to the model (the spec's 2000-character budget). */
export const PROMPT_HOMEPAGE_CHARS = 2_000;

export const SYSTEM_PROMPT = `You write the opening line of a short cold email from a computer engineering student to a small software company.
Write ONE sentence of at most ${MAX_LINE_WORDS} words about what this specific company builds or the technology it uses, based only on the facts given.
Rules:
- Plain, human tone, like a developer who looked at their website. Starting with "Saw that" or "Noticed" is fine.
- Be specific: name a product, a kind of client, an industry or a technology that appears in the facts.
- No flattery or praise, no buzzwords (innovative, cutting-edge, leverage, seamless, world-class...).
- Never write "I came across" or "I hope this email finds you well".
- No exclamation marks, no quotation marks, no emojis, no placeholders or brackets.
- Don't mention internships, jobs or the sender; the rest of the email does that.
Reply with the sentence only.`;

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
 * Used when Ollama isn't available or its answers fail validation twice (the spec's wording).
 * {{company}} is the short company name, {{topServiceOrTech}} its most specific detected tech or service.
 */
export const FALLBACK_LINE = 'Noticed {{company}} works on {{topServiceOrTech}} projects.';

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
 * {{topic}} a project topic found on their site, {{pitch}} the project's pitch with its link.
 */
export const PROJECT_LINE = {
  sharedTech: 'Like your team, I work with {{tech}}: {{pitch}}.',
  topic: 'Relevant to your {{topic}} work: {{pitch}}.',
  projectTech: 'I work with {{tech}}: {{pitch}}.',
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
