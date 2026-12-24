import { describe, expect, it } from 'vitest';
import { templateValues } from '../src/services/composer.js';
import { OMIT } from '../src/services/template.js';
import { STUDENT } from './profile.setup.js';
import { canonicalTech, loadProjects, mainStack, pickProject, projectLine, type Project, type ProjectCompany } from '../src/services/projects.js';

const backtester: Project = {
  name: 'Backtesting platform',
  pitch: 'During an internship I built a backtesting platform that processes 2.2M+ market data records',
  tech: ['Node.js', 'TypeScript', 'PostgreSQL'],
  topics: ['fintech', 'trading'],
};
const djangoApi: Project = {
  name: 'Clinic booking API',
  pitch: 'I built a clinic booking API with Django and PostgreSQL',
  tech: ['Python', 'Django', 'PostgreSQL', 'REST API'],
  topics: ['healthcare'],
  url: 'https://github.com/me/clinic-api',
};
const projects = [backtester, djangoApi];

const company = (overrides: Partial<ProjectCompany>): ProjectCompany => ({
  techStack: [],
  matchedKeywords: [],
  description: null,
  homepageText: null,
  ...overrides,
});

describe('canonicalTech', () => {
  it.each([
    ['Node.js', 'nodejs'],
    ['node', 'nodejs'],
    ['NodeJS', 'nodejs'],
    ['Postgres', 'postgresql'],
    ['PHP development', 'php'],
    ['.NET', 'net'],
    ['C#', 'c#'],
    ['RESTful APIs', 'restapi'],
  ])('%s -> %s', (label, canonical) => {
    expect(canonicalTech(label)).toBe(canonical);
  });
});

describe('pickProject', () => {
  it('prefers the project sharing the most specific tech', () => {
    const match = pickProject(projects, company({ techStack: ['Django', 'Python', 'PostgreSQL', 'REST API'] }));
    expect(match!.project.name).toBe('Clinic booking API');
    expect(match!.sharedTech).toEqual(['Python', 'Django', 'PostgreSQL']);
  });

  it('understands stacks named by acronym', () => {
    const match = pickProject(projects, company({ techStack: ['MERN'] }));
    expect(match!.project.name).toBe('Backtesting platform');
    expect(match!.sharedTech).toEqual(['Node.js']);
  });

  it("prefers the project about the company's main business", () => {
    const clinics = company({ techStack: ['Node.js', 'TypeScript'], description: 'Healthcare software for small clinics' });
    expect(pickProject(projects, clinics)).toMatchObject({ project: { name: 'Clinic booking API' }, sharedTech: [], topics: ['healthcare'] });
  });

  it('uses topics found anywhere on the site to pick the closest, without calling them its business', () => {
    const match = pickProject([djangoApi, backtester], company({ techStack: ['Java'], homepageText: 'Trading terminals and FinTech platforms for brokers' }));
    expect(match).toMatchObject({ project: { name: 'Backtesting platform' }, sharedTech: [], topics: [] });
  });

  it('falls back to the first project', () => {
    expect(pickProject(projects, company({ techStack: ['Java', 'Spring Boot'] }))!.project.name).toBe('Backtesting platform');
  });

  describe('with a sample chosen for when none clearly matches', () => {
    const library: Project = { name: 'Queue library', pitch: 'I published a library that keeps jobs in order', tech: ['Node.js', 'PostgreSQL'], topics: [], fallback: true };
    const shop: Project = { name: 'Shop', pitch: 'I built a shop with Express and MongoDB', tech: ['Node.js', 'Express.js', 'MongoDB'], topics: ['e-commerce'] };
    const picked = (overrides: Partial<ProjectCompany>) => pickProject([backtester, djangoApi, shop, library], company(overrides))!.project.name;

    it('mentions it when nothing matches, or only words on the site do', () => {
      expect(picked({ techStack: ['Java'] })).toBe('Queue library');
      expect(picked({ techStack: ['REST API', 'Backend'] })).toBe('Queue library');
      // "Trusted by" isn't what the company does.
      expect(picked({ description: 'Cyber insurance for every team', homepageText: 'Trusted by fintech, healthcare and e-commerce brands' })).toBe('Queue library');
    });

    it('mentions it when several samples match as well as each other', () => {
      expect(picked({ techStack: ['Node.js'] })).toBe('Queue library');
      // Two others share as much, and it shares less: still no clear match.
      expect(pickProject([backtester, { ...backtester, name: 'Another' }, library], company({ techStack: ['Node.js', 'TypeScript'] }))!.project.name).toBe('Queue library');
    });

    it('prefers a clear match: the main business, or the most shared tools of all', () => {
      expect(picked({ description: 'Acme is a fintech startup.' })).toBe('Backtesting platform');
      expect(picked({ techStack: ['Node.js', 'MongoDB'] })).toBe('Shop');
      expect(picked({ techStack: ['Django'] })).toBe('Clinic booking API');
      // Both at once: what the company does says more than its tools.
      expect(picked({ techStack: ['Node.js', 'MongoDB', 'Express.js'], description: 'Acme is a fintech startup.' })).toBe('Backtesting platform');
    });

    it('lets the shared tools decide between two samples about its business', () => {
      const ledger: Project = { ...djangoApi, name: 'Ledger', topics: ['fintech'] };
      const match = (techStack: string[]) => pickProject([backtester, ledger, library], company({ techStack, description: 'Acme is a fintech startup.' }))!.project.name;
      expect(match(['Django'])).toBe('Ledger');
      expect(match(['Java'])).toBe('Backtesting platform');
    });
  });
});

describe('projectLine', () => {
  it('says what you share with the company', () => {
    expect(projectLine(pickProject(projects, company({ techStack: ['Node.js', 'MongoDB', 'PostgreSQL'] }))!)).toBe(
      'Like you, I work with Node.js and PostgreSQL. During an internship I built a backtesting platform that processes 2.2M+ market data records.',
    );
  });

  it('mentions a matching topic and adds the link', () => {
    expect(projectLine({ project: djangoApi, sharedTech: [], topics: ['healthcare'], stack: [] })).toBe(
      'I built a clinic booking API with Django and PostgreSQL (https://github.com/me/clinic-api), which is close to your healthcare work.',
    );
  });

  it('names your stack when nothing matches', () => {
    expect(projectLine(pickProject(projects, company({ techStack: ['Java'] }))!)).toBe(
      'Most of my work is in PostgreSQL, Node.js and TypeScript. During an internship I built a backtesting platform that processes 2.2M+ market data records.',
    );
    // Without a stack (every tech general), the project's own tech.
    expect(projectLine({ project: backtester, sharedTech: [], topics: [], stack: [] })).toBe(
      'Most of my work is in Node.js, TypeScript and PostgreSQL. During an internship I built a backtesting platform that processes 2.2M+ market data records.',
    );
    expect(projectLine({ project: { ...backtester, tech: [] }, sharedTech: [], topics: [], stack: [] })).toMatch(/^During an internship I built/);
    // A pitch written in lower case still starts its sentence with a capital.
    expect(projectLine({ project: { ...backtester, pitch: 'built a trading engine', tech: [] }, sharedTech: [], topics: [], stack: [] })).toBe(
      'Built a trading engine.',
    );
  });

  describe('names nothing twice', () => {
    const shop: Project = { name: 'Shop', pitch: 'I built a shop backend with Express and MongoDB', tech: ['Node.js', 'Express.js', 'MongoDB'], topics: [] };
    const trading: Project = { name: 'Trading', pitch: 'I built a Node.js trading platform', tech: ['Node.js', 'Express.js', 'PostgreSQL'], topics: ['fintech', 'algo trading', 'social network'] };
    const library: Project = { name: 'Library', pitch: 'I published a library that keeps jobs in order in PostgreSQL', tech: ['Node.js', 'TypeScript', 'PostgreSQL'], topics: ['podcast'], fallback: true };
    const line = (samples: readonly Project[], overrides: Partial<ProjectCompany> = {}) => projectLine(pickProject(samples, company(overrides))!);

    it('leaves out shared tools that the sample names itself', () => {
      expect(line([shop], { techStack: ['MongoDB', 'Node.js', 'Express.js'] })).toBe('Like you, I work with Node.js. I built a shop backend with Express and MongoDB.');
      // Nothing left to share: what you mostly use says more.
      expect(line([shop], { techStack: ['MongoDB'] })).toBe('Most of my work is in Node.js. I built a shop backend with Express and MongoDB.');
    });

    it('leaves them out of your stack, and says no stack when the sample names what you use most', () => {
      expect(line([trading, shop, library])).toBe('Most of my work is in Node.js, Express.js and TypeScript. I published a library that keeps jobs in order in PostgreSQL.');
      expect(line([trading])).toBe('I built a Node.js trading platform.');
      expect(line([{ ...trading, pitch: 'I built an app in React Native and Node', tech: ['React Native', 'Node.js'] }])).toBe('I built an app in React Native and Node.');
      // "go" is a word here, not the language.
      expect(line([{ ...trading, pitch: 'I built an app for people who go hiking', tech: ['Go'] }])).toBe('Most of my work is in Go. I built an app for people who go hiking.');
    });

    it("doesn't repeat the topic when the sample says it", () => {
      expect(line([trading], { description: 'Acme is a fintech startup.' })).toBe('I built a Node.js trading platform, which is close to your fintech work.');
      expect(line([trading], { description: 'Algo trading software for families.' })).toBe('I built a Node.js trading platform, which is close to what you do.');
      expect(line([trading], { description: 'We are a fintech startup. Acme is an algo trading platform.' })).toBe('I built a Node.js trading platform, which is close to your fintech work.');
      // Not "your social network work", nor "a player for podcasts ... your podcast work".
      expect(line([trading], { description: 'A social network for gardeners.' })).toBe('I built a Node.js trading platform, which is close to what you do.');
      expect(line([{ ...library, pitch: 'I made a player for podcasts' }], { description: 'A podcast studio.' })).toBe('I made a player for podcasts, which is close to what you do.');
    });
  });
});

describe('mainStack', () => {
  it('lists the specific tech used in most projects, ties in the order first listed', () => {
    expect(mainStack(projects)).toEqual(['PostgreSQL', 'Node.js', 'TypeScript']);
    const api = (tech: string[]): Project => ({ name: 'x', pitch: 'I built an API for a shop', tech, topics: [] });
    expect(mainStack([api(['Node.js', 'Express.js', 'REST API']), api(['Node.js', 'MongoDB', 'Express.js']), api(['Node.js', 'PostgreSQL'])])).toEqual([
      'Node.js',
      'Express.js',
      'MongoDB',
    ]);
    expect(mainStack([api(['REST API', 'Backend'])])).toEqual([]);
    // Next to one of them: its own tools first among equals, without those its pitch names.
    expect(mainStack([api(['Node.js', 'Prisma']), api(['Node.js', 'TypeScript'])], api(['TypeScript']))).toEqual(['Node.js', 'TypeScript', 'Prisma']);
    expect(mainStack(projects, djangoApi)).toEqual(['Python', 'Node.js', 'TypeScript']);
  });
});

describe('your work samples', () => {
  it('give every email a project line', async () => {
    const shipped = await loadProjects();
    expect(shipped).toEqual(STUDENT.samples);
    const values = templateValues({ lead: { name: null, personalizedLine: 'x' }, company: { name: 'Acme', techStack: ['Java'] } }, shipped);
    expect(values.projectLine).toMatch(/\.$/);
  });

  it('are optional', () => {
    expect(pickProject([], company({ techStack: ['Java'] }))).toBeNull();
    expect(templateValues({ lead: { name: null, personalizedLine: 'x' }, company: { name: 'Acme' } }, []).projectLine).toBe(OMIT);
  });
});
