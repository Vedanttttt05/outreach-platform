import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { PROJECT_LINE, PROJECT_TECH_ALIASES, STACK_PARTS } from '../config/personalization.js';
import type { Company } from '../db/client.js';
import { activeField, profile, profileSaved, projectSchema } from './activeProfile.js';
import { isMainBusiness } from './mainBusiness.js';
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
export type ProjectCompany = Pick<Company, 'techStack' | 'matchedKeywords' | 'description' | 'homepageText'> & { name?: string | null };

export interface ProjectMatch {
  project: Project;
  /** Your project's tech that the company uses too, in the company's wording ("Node.js"). */
  sharedTech: string[];
  /** Your project's topics that are clearly the company's main business. */
  topics: string[];
  /** The specific tech used in most of your projects, most used first: your stack, when nothing matches. Null when the pitch names the first of it already. */
  stack: string[] | null;
}

/** "Node.js", "node", "NodeJS" -> "nodejs"; aliases map to one spelling. */
export function canonicalTech(label: string): string {
  const compact = label.toLowerCase().replace(/[^a-z0-9#+]/g, '');
  return PROJECT_TECH_ALIASES[compact] ?? compact;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unspecificTech = () => new Set(activeField().line.unspecific.map(canonicalTech));

/** Whether the text names this tech, however it's written there: "Express" is Express.js. */
function namesTech(text: string, tech: string): boolean {
  const wanted = canonicalTech(tech);
  const words = text.match(/[\p{L}\p{N}.#+-]+/gu) ?? [];
  // "Go" and "C" only as written: they're words or letters too.
  const isIt = (written: string) => canonicalTech(written) === wanted && (wanted.length > 2 || written === tech);
  return words.some((word, i) => isIt(word) || (i + 1 < words.length && isIt(`${word} ${words[i + 1]!}`)));
}

/**
 * Up to three specific technologies, the ones used in most projects first (ties: as first listed). Said next to `mentioned`, a tie
 * goes to that project's own, and what its pitch names already is left out.
 */
export function mainStack(projects: readonly Project[], mentioned?: Project): string[] {
  const unspecific = unspecificTech();
  const own = new Set(mentioned?.tech.map(canonicalTech));
  const counts = new Map<string, { label: string; count: number; own: number }>();
  for (const project of projects) {
    for (const tech of new Set(project.tech.map(canonicalTech))) {
      if (unspecific.has(tech)) continue;
      const label = project.tech.find((t) => canonicalTech(t) === tech)!;
      const entry = counts.get(tech) ?? { label, count: 0, own: own.has(tech) ? 1 : 0 };
      entry.count++;
      counts.set(tech, entry);
    }
  }
  // Map keeps insertion order and sort is stable, so ties stay in the order first listed.
  const labels = [...counts.values()].sort((a, b) => b.count - a.count || b.own - a.own).map((entry) => entry.label);
  return labels.filter((label) => !mentioned || !namesTech(mentioned.pitch, label)).slice(0, 3);
}

/** The best by `points`, the first listed among equals; `alone` when no other has as many. */
function best<T>(items: readonly T[], points: (item: T) => number): { item: T; points: number; alone: boolean } | null {
  if (items.length === 0) return null;
  const top = Math.max(...items.map(points));
  const winners = items.filter((item) => points(item) === top);
  return { item: winners[0]!, points: top, alone: winners.length === 1 };
}

/**
 * The project to mention, null without projects. A project clearly matches when one of its topics is the company's main business
 * (the most shared tech decides between several), or when it shares more specific tech with the company (Node.js, Django...) than
 * any other. When none does, it's the one you chose for that; without a choice, the closest by anything found on the site, and
 * then the first listed.
 */
export function pickProject(projects: readonly Project[], company: ProjectCompany): ProjectMatch | null {
  const unspecific = unspecificTech();
  const companyTech = new Map<string, string>();
  for (const label of [...company.techStack, ...company.matchedKeywords].flatMap((l) => [l, ...(STACK_PARTS[l] ?? [])])) {
    if (!companyTech.has(canonicalTech(label))) companyTech.set(canonicalTech(label), label);
  }
  const text = `${company.description ?? ''}\n${company.homepageText ?? ''}\n${company.matchedKeywords.join(', ')}`;
  const isMentioned = (topic: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(topic)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

  const candidates = projects.map((project) => {
    const shared = [...new Set(project.tech.map(canonicalTech))].filter((tech) => companyTech.has(tech));
    const specific = shared.filter((tech) => !unspecific.has(tech));
    return {
      project,
      sharedTech: specific.map((tech) => companyTech.get(tech)!),
      topics: project.topics.filter((topic) => isMainBusiness(topic, company)),
      points: specific.length * 3 + (shared.length - specific.length) + project.topics.filter(isMentioned).length * 2,
    };
  });
  const sameBusiness = best(candidates.filter(({ topics }) => topics.length > 0), ({ sharedTech }) => sharedTech.length);
  const sameTools = best(candidates, ({ sharedTech }) => sharedTech.length);
  const chosen =
    sameBusiness?.item ??
    (sameTools && sameTools.points > 0 && sameTools.alone ? sameTools.item : undefined) ??
    candidates.find(({ project }) => project.fallback) ??
    best(candidates, ({ points }) => points)?.item;
  if (!chosen) return null;
  const { project, sharedTech, topics } = chosen;
  const [mostUsed] = mainStack(projects);
  return { project, sharedTech, topics, stack: mostUsed && namesTech(project.pitch, mostUsed) ? null : mainStack(projects, project) };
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

/** Whether `text` has one of the topic's words already: "algo trading" after "a trading platform". */
function repeats(topic: string, text: string): boolean {
  const wordsOf = (from: string) => (from.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => word.replace(/(?<=\p{L}{3})s$/u, ''));
  const there = new Set(wordsOf(text));
  return wordsOf(topic).some((word) => there.has(word));
}

/** The {{projectLine}} sentences: why this project, what it is, and its link. No tool or topic is named twice. */
export function projectLine(match: ProjectMatch): string {
  const { project, sharedTech, topics } = match;
  const pitch = `${upperFirst(project.pitch)}${project.url ? ` (${project.url})` : ''}`;
  const fill = (pattern: string, values: Record<string, string>) =>
    pattern.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => values[key] ?? '');
  const unnamed = (tech: readonly string[]) => tech.filter((label) => !namesTech(project.pitch, label));

  const shared = unnamed(sharedTech).slice(0, 2);
  if (shared.length > 0) return fill(PROJECT_LINE.sharedTech, { tech: joinList(shared), pitch });
  if (topics.length > 0) {
    const topic = topics.find((one) => !repeats(`${one} work`, project.pitch) && !/work/i.test(one));
    return topic ? fill(PROJECT_LINE.topic, { topic: asWritten(topic), pitch }) : fill(PROJECT_LINE.sameWords, { pitch });
  }
  const stack = match.stack?.length === 0 ? unnamed(project.tech).slice(0, 3) : match.stack;
  if (stack && stack.length > 0) return fill(PROJECT_LINE.projectTech, { tech: joinList(stack), pitch });
  return `${pitch}.`;
}
