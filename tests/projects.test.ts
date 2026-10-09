import { describe, expect, it } from 'vitest';
import { templateValues } from '../src/services/composer.js';
import { canonicalTech, loadProjects, pickProject, projectLine, type Project, type ProjectCompany } from '../src/services/projects.js';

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
    expect(match.project.name).toBe('Clinic booking API');
    expect(match.sharedTech).toEqual(['Python', 'Django', 'PostgreSQL']);
  });

  it('understands stacks named by acronym', () => {
    const match = pickProject(projects, company({ techStack: ['MERN'] }));
    expect(match.project.name).toBe('Backtesting platform');
    expect(match.sharedTech).toEqual(['Node.js']);
  });

  it('uses topics found on the site', () => {
    const match = pickProject(projects, company({ techStack: ['Java'], homepageText: 'Trading terminals and FinTech platforms for brokers' }));
    expect(match).toMatchObject({ project: { name: 'Backtesting platform' }, sharedTech: [], topics: ['fintech', 'trading'] });
  });

  it('falls back to the first project', () => {
    expect(pickProject(projects, company({ techStack: ['Java', 'Spring Boot'] })).project.name).toBe('Backtesting platform');
  });
});

describe('projectLine', () => {
  it('says what you share with the company', () => {
    expect(projectLine(pickProject(projects, company({ techStack: ['Node.js', 'MongoDB', 'PostgreSQL'] })))).toBe(
      'Like your team, I work with Node.js and PostgreSQL. During an internship I built a backtesting platform that processes 2.2M+ market data records.',
    );
  });

  it('mentions a matching topic and adds the link', () => {
    expect(projectLine({ project: djangoApi, sharedTech: [], topics: ['healthcare'] })).toBe(
      'I built a clinic booking API with Django and PostgreSQL (https://github.com/me/clinic-api), which is close to your healthcare work.',
    );
  });

  it('names your tech when nothing matches', () => {
    expect(projectLine({ project: backtester, sharedTech: [], topics: [] })).toBe(
      'Most of my work is in Node.js, TypeScript and PostgreSQL. During an internship I built a backtesting platform that processes 2.2M+ market data records.',
    );
    expect(projectLine({ project: { ...backtester, tech: [] }, sharedTech: [], topics: [] })).toMatch(/^During an internship I built/);
    // A pitch written in lower case still starts its sentence with a capital.
    expect(projectLine({ project: { ...backtester, pitch: 'built a trading engine', tech: [] }, sharedTech: [], topics: [] })).toBe('Built a trading engine.');
  });
});

describe('templates/projects.json', () => {
  it('is valid and gives every email a project line', async () => {
    const shipped = await loadProjects();
    expect(shipped.length).toBeGreaterThan(0);
    const values = templateValues({ lead: { name: null, personalizedLine: 'x' }, company: { name: 'Acme', techStack: ['Java'] } }, shipped);
    expect(values.projectLine).toMatch(/\.$/);
  });
});
