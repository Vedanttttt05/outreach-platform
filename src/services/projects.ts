import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { PROJECT_LINE, PROJECT_TECH_ALIASES, STACK_PARTS, UNSPECIFIC_TECH } from '../config/personalization.js';
import type { Company } from '../db/client.js';
import { TEMPLATE_DIR, TemplateError } from './template.js';

export const PROJECTS_FILE = 'templates/projects.json';

const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

const projectSchema = z.object({
  name: z.string().trim().min(1),
  /** What you built, as it should read in the email: "during an internship I built ...". */
  pitch: z.string().trim().min(10).transform((s) => s.replace(/[\s.]+$/, '')),
  /** Technologies used; matched against the company's stack ("Node.js", "PostgreSQL"). */
  tech: z.array(z.string().trim().min(1)).default([]),
  /** Domains it relates to; matched against the company's site text ("fintech", "logistics"). */
  topics: z.array(z.string().trim().min(1)).default([]),
  url: z.preprocess(blankToUndefined, z.url().optional()),
});

const projectsSchema = z.object({ projects: z.array(projectSchema).min(1, 'list at least one project') });

export type Project = z.infer<typeof projectSchema>;

/** Your projects from templates/projects.json; throws a TemplateError saying what to fix. */
export async function loadProjects(): Promise<Project[]> {
  let source: string;
  try {
    source = await readFile(join(TEMPLATE_DIR, 'projects.json'), 'utf8');
  } catch {
    throw new TemplateError(`${PROJECTS_FILE} is missing: describe your projects there (see README)`);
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
}

/** "Node.js", "node", "NodeJS" -> "nodejs"; aliases map to one spelling. */
export function canonicalTech(label: string): string {
  const compact = label.toLowerCase().replace(/[^a-z0-9#+]/g, '');
  return PROJECT_TECH_ALIASES[compact] ?? compact;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const UNSPECIFIC = new Set(UNSPECIFIC_TECH.map(canonicalTech));

/**
 * The project to mention: the most shared specific tech (Node.js, Django...) wins, then shared general
 * tech (REST API...) and topics; ties go to the project listed first.
 */
export function pickProject(projects: readonly Project[], company: ProjectCompany): ProjectMatch {
  const companyTech = new Map<string, string>();
  for (const label of [...company.techStack, ...company.matchedKeywords].flatMap((l) => [l, ...(STACK_PARTS[l] ?? [])])) {
    if (!companyTech.has(canonicalTech(label))) companyTech.set(canonicalTech(label), label);
  }
  const text = `${company.description ?? ''}\n${company.homepageText ?? ''}\n${company.matchedKeywords.join(', ')}`;

  let best: (ProjectMatch & { points: number }) | null = null;
  for (const project of projects) {
    const shared = [...new Set(project.tech.map(canonicalTech))].filter((tech) => companyTech.has(tech));
    const specific = shared.filter((tech) => !UNSPECIFIC.has(tech));
    const topics = project.topics.filter((topic) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(topic)}(?![\\p{L}\\p{N}])`, 'iu').test(text));
    const points = specific.length * 3 + (shared.length - specific.length) + topics.length * 2;
    if (!best || points > best.points) {
      best = { project, sharedTech: specific.map((tech) => companyTech.get(tech)!), topics, points };
    }
  }
  const { points: _points, ...match } = best!;
  return match;
}

const joinList = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** "During an internship I built" -> "during an internship I built"; "I built", "REST APIs", "PostgreSQL" stay. */
function lowerFirst(text: string): string {
  const firstWord = text.split(/\s/)[0] ?? '';
  if (firstWord === 'I' || /^[A-Z0-9]{2,}/.test(firstWord) || /[a-z][A-Z]/.test(firstWord)) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The {{projectLine}} sentence: why this project, what it is, and its link. */
export function projectLine(match: ProjectMatch): string {
  const { project, sharedTech, topics } = match;
  const pitch = `${lowerFirst(project.pitch)}${project.url ? ` (${project.url})` : ''}`;
  const fill = (pattern: string, values: Record<string, string>) =>
    pattern.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => values[key] ?? '');
  if (sharedTech.length > 0) return fill(PROJECT_LINE.sharedTech, { tech: joinList(sharedTech.slice(0, 2)), pitch });
  if (topics.length > 0) return fill(PROJECT_LINE.topic, { topic: topics[0]!, pitch });
  if (project.tech.length > 0) return fill(PROJECT_LINE.projectTech, { tech: joinList(project.tech.slice(0, 3)), pitch });
  return `${upperFirst(pitch)}.`;
}
