import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from '../utils/errors.js';
import { profile } from './activeProfile.js';

/** job-*: the same emails for companies you asked for a full-time job (Company.pitch "job"). */
export const TEMPLATE_NAMES = ['initial', 'followup1', 'followup2', 'linkedin', 'job-initial', 'job-followup1', 'job-followup2'] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];
/** First emails: the only ones with a subject (follow-ups reply in the same thread). */
export const FIRST_EMAILS: readonly TemplateName[] = ['initial', 'job-initial'];

/** templates/ at the project root, whichever directory the command runs from. */
export const TEMPLATE_DIR = fileURLToPath(new URL('../../templates/', import.meta.url));

/** A template that can't be used as written: missing subject, unknown or empty placeholder... */
export class TemplateError extends UserError {
  override name = 'TemplateError';
}

export interface Template {
  name: TemplateName;
  /** Only first emails have one; follow-ups reply as "Re: <original subject>". */
  subject: string | null;
  body: string;
}

export interface RenderedTemplate {
  subject: string | null;
  text: string;
  html: string;
}

const PLACEHOLDER = /\{\{\s*(\w+)\s*\}\}/g;
const fileOf = (name: TemplateName) => `templates/${name}.md`;

/** Splits off the "Subject: ..." first line and checks the template's shape. */
export function parseTemplate(name: TemplateName, source: string): Template {
  const lines = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const first = lines.findIndex((line) => line.trim() !== '');
  let subject: string | null = null;
  if (first >= 0 && /^subject\s*:/i.test(lines[first]!.trim())) {
    subject = lines[first]!.trim().replace(/^subject\s*:\s*/i, '');
    lines.splice(0, first + 1);
  }
  const body = lines.join('\n').trim();

  if (FIRST_EMAILS.includes(name) && !subject) throw new TemplateError(`${fileOf(name)} must start with a "Subject: ..." line`);
  if (name === 'linkedin' && subject !== null) {
    throw new TemplateError(`${fileOf(name)} is a LinkedIn connection note, which has no subject: remove its Subject line`);
  }
  if (!FIRST_EMAILS.includes(name) && subject !== null) {
    throw new TemplateError(`${fileOf(name)}: follow-ups reply in the same thread as "Re: <original subject>", so remove its Subject line`);
  }
  if (!body) throw new TemplateError(`${fileOf(name)} has no body`);
  return { name, subject, body };
}

/** The template you rewrote on the Setup page, or the file in templates/. */
export async function loadTemplate(name: TemplateName): Promise<Template> {
  const own = profile().templates[name];
  if (own) return parseTemplate(name, own);
  return parseTemplate(name, await templateFile(name));
}

/** The text of templates/<name>.md. */
export async function templateFile(name: TemplateName): Promise<string> {
  try {
    return await readFile(join(TEMPLATE_DIR, `${name}.md`), 'utf8');
  } catch {
    throw new TemplateError(`${fileOf(name)} is missing`);
  }
}

/** A value that is fine to leave out: a paragraph that is only this placeholder disappears. */
export const OMIT = Symbol('omit');

/**
 * Fills {{placeholders}}. Fails loudly instead of sending a broken email: an unknown placeholder, an
 * empty value (with `hints` saying how to fix it) or leftover braces all throw a TemplateError.
 */
export function renderTemplate(
  template: Template,
  values: Readonly<Record<string, string | null | undefined | typeof OMIT>>,
  hints: Readonly<Record<string, string>> = {},
): RenderedTemplate {
  const problems = new Set<string>();
  const fill = (text: string) =>
    text.replace(PLACEHOLDER, (_match, key: string) => {
      if (!(key in values)) {
        problems.add(`unknown placeholder {{${key}}} (available: ${Object.keys(values).map((k) => `{{${k}}}`).join(', ')})`);
        return '';
      }
      const given = values[key];
      if (given === OMIT) return '';
      const value = given?.trim();
      if (!value) problems.add(`{{${key}}} has no value${hints[key] ? ` (${hints[key]})` : ''}`);
      return value ?? '';
    });

  const subject = template.subject === null ? null : fill(template.subject);
  const onlyOmitted = (paragraph: string) => {
    const key = paragraph.match(/^\s*\{\{\s*(\w+)\s*\}\}\s*$/)?.[1];
    return key !== undefined && values[key] === OMIT;
  };
  // An omitted value inside a paragraph takes the space around it along.
  const text = fill(template.body.split(/\n{2,}/).filter((paragraph) => !onlyOmitted(paragraph)).join('\n\n')).replace(/[ \t]+$/gm, '');
  if (problems.size > 0) throw new TemplateError(`${fileOf(template.name)}: ${[...problems].join('; ')}`);

  // Braces left after filling are a typo ("{{first name}}", "{company}") or came in through a value.
  const leftover = `${subject ?? ''}\n${text}`.match(/\{\{[^}]*\}?\}?|\{[A-Za-z_]+\}/);
  if (leftover) throw new TemplateError(`${fileOf(template.name)}: unfilled placeholder "${leftover[0]}"`);
  return { subject, text, html: textToHtml(text) };
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);

/** Escaped text with http(s) URLs turned into links (trailing punctuation stays outside the link). */
function linkify(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, (url) => `<a href="${url}">${url}</a>`);
}

/** The simple HTML alternative of a plain-text email: paragraphs, line breaks and clickable links. */
export function textToHtml(text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 12px">${linkify(escapeHtml(p.trim())).replace(/\n/g, '<br>\n')}</p>`);
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222">\n${paragraphs.join('\n')}\n</div>`;
}
