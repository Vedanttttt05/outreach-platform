import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { PROJECT_LINE, PROJECT_TECH_ALIASES, STACK_PARTS } from '../config/personalization.js';
import type { Company } from '../db/client.js';
import { activeField, profile, profileSaved, projectSchema } from './activeProfile.js';
import { TEMPLATE_DIR, TemplateError } from './template.js';

/** Where work samples were kept before the Setup page; still read until it's filled in. */
export const PROJECTS_FILE = 'templates/projects.json';

const projectsSchema = z.object({ projects: z.array(projectSchema).min(1, 'list at least one project') });

export type Project = z.infer<typeof projectSchema>;

/** The work samples from your profile (none is fine). Before Setup: templates/projects.json, if it's there. */
export async function loadProjects(): Promise<Project[]> {
  if (profileSaved()) return profile().samples;
  let source: string;
  try {
    source = await readFile(join(TEMPLATE_DIR, 'projects.json'), 'utf8');
  } catch {
    return [];
  }
  let json: unknown;
  try {
    json = JSON.parse(source.replace(/^﻿/, ''));
  } catch (error) {
    throw new TemplateError(`${PROJECTS_FILE} isn't valid JSON: ${(error as Error).message}`);
  }
  const parsed = projectsSchema.safeParse(json);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(file)'}: ${i.message}`).join('; ');
    throw new TemplateError(`${PROJECTS_FILE}: ${issues}`);
  }
  return parsed.data.projects;
}

/** What the company's site says about it. */
export type ProjectCompany = Pick<Company, 'techStack' | 'matchedKeywords' | 'description' | 'homepageText'>;

export interface ProjectMatch {
  project: Project;
  /** Your project's tech that the company uses too, in the company's wording ("Node.js"). */
  sharedTech: string[];
  /** Your project's topics found on the company's site. */
  topics: string[];
  /** The specific tech used in most of your projects, most used first: your stack, when nothing matches. */
  stack: string[];
}

/** "Node.js", "node", "NodeJS" -> "nodejs"; aliases map to one spelling. */
export function canonicalTech(label: string): string {
  const compact = label.toLowerCase().replace(/[^a-z0-9#+]/g, '');
  return PROJECT_TECH_ALIASES[compact] ?? compact;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unspecificTech = () => new Set(activeField().line.unspecific.map(canonicalTech));

/** Up to three specific technologies, the ones used in most projects first (ties: as first listed). */
export function mainStack(projects: readonly Project[]): string[] {
  const unspecific = unspecificTech();
  const counts = new Map<string, { label: string; count: number }>();
  for (const project of projects) {
    for (const tech of new Set(project.tech.map(canonicalTech))) {
      if (unspecific.has(tech)) continue;
      const label = project.tech.find((t) => canonicalTech(t) === tech)!;
      const entry = counts.get(tech) ?? { label, count: 0 };
      entry.count++;
      counts.set(tech, entry);
    }
  }
  // Map keeps insertion order and sort is stable, so ties stay in the order first listed.
  return [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 3).map((entry) => entry.label);
}

/**
 * The project to mention: the most shared specific tech (Node.js, Django...) wins, then shared general
 * tech (REST API...) and topics; ties go to the project listed first. Null without projects.
 */
export function pickProject(projects: readonly Project[], company: ProjectCompany): ProjectMatch | null {
  const unspecific = unspecificTech();
  const companyTech = new Map<string, string>();
  for (const label of [...company.techStack, ...company.matchedKeywords].flatMap((l) => [l, ...(STACK_PARTS[l] ?? [])])) {
    if (!companyTech.has(canonicalTech(label))) companyTech.set(canonicalTech(label), label);
  }
  const text = `${company.description ?? ''}\n${company.homepageText ?? ''}\n${company.matchedKeywords.join(', ')}`;

  let best: (ProjectMatch & { points: number }) | null = null;
  for (const project of projects) {
    const shared = [...new Set(project.tech.map(canonicalTech))].filter((tech) => companyTech.has(tech));
    const specific = shared.filter((tech) => !unspecific.has(tech));
    const topics = project.topics.filter((topic) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(topic)}(?![\\p{L}\\p{N}])`, 'iu').test(text));
    const points = specific.length * 3 + (shared.length - specific.length) + topics.length * 2;
    if (!best || points > best.points) {
      best = { project, sharedTech: specific.map((tech) => companyTech.get(tech)!), topics, stack: [], points };
    }
  }
  if (!best) return null;
  const { points: _points, ...match } = best;
  return { ...match, stack: mainStack(projects) };
}

const joinList = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "seo" as the field writes it, "SEO". */
function asWritten(topic: string): string {
  const { strong, related } = activeField().scoring;
  const label = [...strong, ...related].find((t) => t.label.toLowerCase() === topic.toLowerCase())?.label;
  return label && label === label.toUpperCase() ? label : topic;
}

/** The {{projectLine}} sentences: why this project, what it is, and its link. */
export function projectLine(match: ProjectMatch): string {
  const { project, sharedTech, topics } = match;
  const pitch = `${upperFirst(project.pitch)}${project.url ? ` (${project.url})` : ''}`;
  const fill = (pattern: string, values: Record<string, string>) =>
    pattern.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => values[key] ?? '');
  if (sharedTech.length > 0) return fill(PROJECT_LINE.sharedTech, { tech: joinList(sharedTech.slice(0, 2)), pitch });
  if (topics.length > 0) return fill(PROJECT_LINE.topic, { topic: asWritten(topics[0]!), pitch });
  const stack = match.stack.length > 0 ? match.stack : project.tech.slice(0, 3);
  if (stack.length > 0) return fill(PROJECT_LINE.projectTech, { tech: joinList(stack), pitch });
  return `${pitch}.`;
}
