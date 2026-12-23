import { parseArgs } from 'node:util';
import { env } from '../config/env.js';
import { prisma, type EmailSource, type LineSource } from '../db/client.js';
import { findCityByName } from '../services/cities.js';
import { firstNameFor, GREETING_FALLBACK, sendingSetupIssues } from '../services/composer.js';
import { loadProfile } from '../services/profile.js';
import { approveLeads, editLead, LEAD_COMPANY_SELECT, LEAD_ORDER, leadWhere, previewEmail, setLeadStatus } from '../services/review.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { ask } from './prompt.js';

const USAGE = `Usage:
  npm run review                       go through queued leads, best companies first
  npm run review -- --city "Pune"      one city
  npm run review -- --min-score 7      only companies scoring 7+

The web UI (npm run ui → Review) does the same with a friendlier screen.`;

const LINE_SOURCE: Record<LineSource, string> = { OLLAMA: 'Ollama', FALLBACK: 'rule-based', MANUAL: 'edited', CSV: 'imported' };
const EMAIL_SOURCE: Record<EmailSource, string> = {
  SCRAPED_SITE: 'their website',
  LISTING: 'business listing',
  GITHUB_PROFILE: 'GitHub',
  HUNTER: 'Hunter',
  PATTERN_GUESS: 'guessed',
  NAME_PATTERN: 'named on the site, address confirmed',
  CSV: 'imported',
  MANUAL: 'typed in by you',
};

async function loadQueue(cityName: string | undefined, minScore: number | undefined) {
  let city: number | undefined;
  if (cityName) {
    const found = await findCityByName(cityName);
    if (!found) throw new UserError(`"${cityName}" isn't a saved city. Run \`npm run city:list\`.`);
    city = found.id;
  }
  return prisma.lead.findMany({
    where: leadWhere({ view: 'review', city, minScore }),
    orderBy: LEAD_ORDER,
    include: { company: { select: LEAD_COMPANY_SELECT } },
  });
}

type QueuedLead = Awaited<ReturnType<typeof loadQueue>>[number];

function card(lead: QueuedLead, position: number, total: number): string {
  const c = lead.company;
  const place = [c?.city?.name, c?.locality && c.locality !== c.city?.name ? `(${c.locality})` : null].filter(Boolean).join(' ');
  const greeting = `"Hi ${firstNameFor(lead.name) ?? GREETING_FALLBACK},"`;
  const line = lead.personalizedLine
    ? `${lead.personalizedLine}  [${lead.lineSource ? LINE_SOURCE[lead.lineSource] : 'unknown'}]`
    : '(none yet: choose "Edit opening line", or run npm run personalize)';
  return [
    '',
    `${'─'.repeat(70)} ${position} / ${total}`,
    `[${c?.score ?? '-'}] ${c?.name ?? '(no company)'}${place ? ` · ${place}` : ''}${c?.website ? ` · ${c.website}` : ''}`,
    c?.matchedKeywords.length ? `     ${c.matchedKeywords.join(', ')}` : null,
    `To:   ${lead.email}${lead.name ? ` (${lead.name}${lead.role ? `, ${lead.role}` : ''})` : lead.role ? ` (${lead.role})` : ''} · ${greeting}`,
    `      ${lead.confidence} confidence, found via ${EMAIL_SOURCE[lead.emailSource]}`,
    `Line: ${line}`,
  ]
    .filter((row): row is string => row !== null)
    .join('\n');
}

async function showPreview(id: number): Promise<void> {
  try {
    const preview = await previewEmail(id);
    // Setup issues were already listed when the review started.
    console.log(`\nTo: ${preview.to}\nSubject: ${preview.subject}\nAttachment: ${preview.attachment ?? '(none: no resume file at RESUME_PATH)'}\n\n${preview.text}\n`);
  } catch (error) {
    logger.error(`Can't render this email: ${errorMessage(error)}`);
  }
}

function parseCli() {
  try {
    const { values } = parseArgs({
      options: { city: { type: 'string' }, 'min-score': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    });
    const raw = values['min-score'];
    const minScore = raw === undefined ? undefined : Number(raw);
    if (minScore !== undefined && !Number.isInteger(minScore)) throw new Error(`--min-score must be a whole number (got "${raw}")`);
    return { city: values.city, minScore, help: values.help ?? false };
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
}

async function main(): Promise<void> {
  const options = parseCli();
  if (options.help) {
    console.log(USAGE);
    return;
  }
  await loadProfile();
  const queue = await loadQueue(options.city, options.minScore);
  if (queue.length === 0) {
    logger.info(`Nothing to review: no queued leads at companies scoring ${options.minScore ?? env.MIN_SCORE}+.`);
    return;
  }
  for (const issue of await sendingSetupIssues()) logger.warn(issue);
  logger.info(`${queue.length} leads to review, best companies first. Ctrl+C stops; decisions so far are saved.`);

  const tally = { approved: 0, rejected: 0, skipped: 0 };
  const decided = new Set<number>();
  try {
    for (let i = 0; i < queue.length; i++) {
      let lead = queue[i]!;
      if (decided.has(lead.id)) continue;
      let next = false;
      while (!next) {
        console.log(card(lead, i + 1, queue.length));
        const { action } = await ask({
          type: 'select',
          name: 'action',
          message: 'Action',
          choices: [
            { title: 'Approve', value: 'approve', disabled: !lead.personalizedLine },
            { title: 'Edit opening line', value: 'edit' },
            { title: 'Edit name used in "Hi ...,"', value: 'name' },
            { title: 'Preview the full email', value: 'preview' },
            { title: 'Skip for now', value: 'skip' },
            { title: 'Reject', value: 'reject' },
            { title: 'Approve all remaining with score >= N', value: 'bulk' },
            { title: 'Quit', value: 'quit' },
          ],
          initial: lead.personalizedLine ? 0 : 1,
        });

        if (action === 'approve') {
          await setLeadStatus(lead.id, 'READY');
          tally.approved++;
          next = true;
        } else if (action === 'edit') {
          const { line } = await ask({
            type: 'text',
            name: 'line',
            message: 'Opening line (Tab inserts the current one to edit)',
            initial: lead.personalizedLine ?? '',
          });
          lead = { ...lead, ...(await editLead(lead.id, { personalizedLine: line })) };
        } else if (action === 'name') {
          const { name } = await ask({
            type: 'text',
            name: 'name',
            message: 'Contact name (empty greets "Hi there,")',
            initial: lead.name ?? '',
          });
          lead = { ...lead, ...(await editLead(lead.id, { name })) };
        } else if (action === 'preview') {
          await showPreview(lead.id);
        } else if (action === 'skip') {
          tally.skipped++;
          next = true;
        } else if (action === 'reject') {
          await setLeadStatus(lead.id, 'REJECTED');
          tally.rejected++;
          next = true;
        } else if (action === 'bulk') {
          const { minScore } = await ask({
            type: 'number',
            name: 'minScore',
            message: 'Approve every remaining lead (with an opening line) whose company scores at least',
            initial: lead.company?.score ?? env.MIN_SCORE,
          });
          const ids = queue.slice(i).filter((l) => !decided.has(l.id) && (l.company?.score ?? -Infinity) >= minScore).map((l) => l.id);
          const count = await approveLeads(ids);
          ids.forEach((id) => decided.add(id));
          tally.approved += count;
          logger.info(`Approved ${count} leads at companies scoring ${minScore}+ (skipped ${ids.length - count} without an opening line).`);
          next = true;
        } else {
          return;
        }
      }
      decided.add(lead.id);
    }
  } finally {
    logger.info(`Review: ${tally.approved} approved, ${tally.rejected} rejected, ${tally.skipped} skipped.`);
  }
}

runMain(main);
