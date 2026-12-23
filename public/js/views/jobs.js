import { api } from '../api.js';
import { emptyState, fmt, html, icon, progressBar, statusPill, toast, withBusy } from '../ui.js';

function summary(job) {
  const r = job.result;
  if (!r) return job.error ?? '';
  const stopped = r.stoppedBecause ? `. ${r.stoppedBecause}` : '';
  if (Array.isArray(r)) {
    const created = r.reduce((sum, row) => sum + row.created, 0);
    return `${fmt.number(created)} new companies`;
  }
  if (typeof r.byOllama === 'number') {
    return `${fmt.number(r.companies)} companies: ${fmt.number(r.byOllama)} by Ollama, ${fmt.number(r.byFallback)} rule-based` +
      (r.autoApproved ? `, ${fmt.number(r.autoApproved)} auto-approved` : '') + stopped;
  }
  if (typeof r.followupsSent === 'number') {
    return `${r.dryRun ? 'Dry run: ' : ''}${fmt.number(r.sent)} sent (${fmt.number(r.followupsSent)} follow-ups)` +
      (r.bounced ? `, ${fmt.number(r.bounced)} bounced` : '') + (r.failed ? `, ${fmt.number(r.failed)} failed` : '') +
      (r.stoppedBecause ? `. ${r.stoppedBecause}` : '');
  }
  if (typeof r.autoReplies === 'number') {
    return `${fmt.number(r.replies)} replies, ${fmt.number(r.bounces)} bounces, ${fmt.number(r.autoReplies)} automatic replies`;
  }
  if (typeof r.qualifiedAfter === 'number') {
    return `${fmt.number(r.changed)} of ${fmt.number(r.checked)} changed; ${fmt.number(r.qualifiedAfter)} qualify (was ${fmt.number(r.qualifiedBefore)})`;
  }
  if (typeof r.found === 'number' && typeof r.checked === 'number') {
    return `${fmt.number(r.checked)} companies checked, ${fmt.number(r.found)} new openings for you`;
  }
  if (typeof r.notFitting === 'number') {
    return `${fmt.number(r.checked)} checked: ${fmt.number(r.fitting)} in your field` +
      (r.products ? ` (${fmt.number(r.products)} with their own product)` : '') +
      `, ${fmt.number(r.notFitting)} not, ${fmt.number(r.unclear)} unclear` +
      (r.failed ? `, ${fmt.number(r.failed)} failed` : '') + stopped;
  }
  if (typeof r.processed === 'number') {
    return `${fmt.number(r.processed)} scored, ${fmt.number(r.qualified)} qualified, ${fmt.number(r.leadsCreated)} contacts`;
  }
  return '';
}

/** What a job type uses, as the queue does: jobs sharing a lane wait for each other. */
const LANE_LABEL = {
  discover: 'web',
  enrich: 'web',
  fitcheck: 'AI',
  personalize: 'AI',
  send: 'mail',
  inbox: 'mail',
  recalculate: 'web + AI',
  contacts: 'web',
  openings: 'job boards',
};
const JOB_ICONS = { discover: 'globe', enrich: 'target', fitcheck: 'sparkles', personalize: 'pencil', recalculate: 'refresh', send: 'send', inbox: 'inbox', contacts: 'search', openings: 'briefcase' };

const jobIcon = (job) => html`<span class="job-icon">${icon(JOB_ICONS[job.type] ?? 'activity')}</span>`;
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

function runningCard(job) {
  const { done, total } = job.progress;
  const percent = total ? Math.floor((done / total) * 100) : 0;
  const eta = fmt.eta(job.startedAt, done, total);
  return html`
    <div class="card job-card" data-job="${job.id}">
      <div class="job-card-head">
        ${jobIcon(job)}
        <div class="grow">
          <h2>${job.label}</h2>
          <div class="muted small"><span class="lane">${LANE_LABEL[job.type] ?? ''}</span>Started ${fmt.ago(job.startedAt)} · running ${fmt.duration(job.startedAt)}</div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="cancel" data-id="${job.id}">${icon('x')}Cancel</button>
      </div>
      ${progressBar(done, total, 'live')}
      <div class="job-progress">
        <span>${total ? html`<strong>${fmt.number(done)}</strong> of ${fmt.number(total)} · ${percent}%` : 'Starting…'}</span>
        <span>${eta}</span>
      </div>
      <div class="log" data-log="${job.id}">${job.events.map((e) => html`<div class="${e.level}"><span class="time">${time(e.at)}</span>  ${e.message}</div>`)}</div>
    </div>`;
}

function runningSection(running) {
  if (running.length === 0) {
    return html`<div class="card">${emptyState('activity', 'Nothing running', 'Start discovery or scoring from the Overview or Cities page, or opening lines from the Review page. Jobs you start show up here with their progress and log.')}</div>`;
  }
  return html`${running.map(runningCard)}`;
}

/** Jobs the last restart stopped: they pick up where they were when resumed. */
function interruptedSection(interrupted) {
  if (!interrupted?.length) return html``;
  return html`
    <div class="banner banner-warn">
      ${icon('refresh')}
      <div>
        <strong>${interrupted.length === 1 ? 'A job was' : `${interrupted.length} jobs were`} stopped when the UI last restarted.</strong>
        Resuming starts ${interrupted.length === 1 ? 'it' : 'them'} again, and most jobs pick up where they stopped.
        <ul>${interrupted.map((job) => html`<li>${job.label}</li>`)}</ul>
      </div>
      <div class="actions">
        <button class="btn btn-sm btn-primary" data-action="resume">${icon('play')}Resume</button>
        <button class="btn btn-sm" data-action="dismiss">Dismiss</button>
      </div>
    </div>`;
}

function queuedSection(queued) {
  if (queued.length === 0) return html``;
  return html`
    <div class="card">
      <div class="card-head"><div>
        <h2>Queued <span class="count">${queued.length}</span></h2>
        <p>Each starts as soon as the job ahead of it in the same lane (web, AI or mail) finishes; different lanes run at the same time.</p>
      </div></div>
      <ul class="queue">
        ${queued.map(
          (job, index) => html`<li>
            <span class="queue-pos">${index + 1}</span>
            <div class="grow"><strong>${job.label}</strong><div class="muted small"><span class="lane">${LANE_LABEL[job.type] ?? ''}</span>queued ${fmt.ago(job.queuedAt)}</div></div>
            <button class="btn btn-sm btn-ghost" data-action="cancel" data-id="${job.id}">Remove</button>
          </li>`,
        )}
      </ul>
    </div>`;
}

function history(jobs) {
  if (jobs.length === 0) return html`<tr><td colspan="5">${emptyState('clock', 'No finished jobs yet', 'Finished jobs are listed here until the UI restarts.')}</td></tr>`;
  return jobs.map(
    (job) => html`<tr>
      <td><div class="history-job">${jobIcon(job)}<strong>${job.label}</strong></div></td>
      <td>${statusPill(job.status)}</td>
      <td class="muted" title="${job.startedAt ? fmt.date(job.startedAt) : ''}">${job.startedAt ? fmt.ago(job.startedAt) : '—'}</td>
      <td class="muted">${job.startedAt ? fmt.duration(job.startedAt, job.finishedAt) : '—'}</td>
      <td class="small">${summary(job)}</td>
    </tr>`,
  );
}

export async function render(root) {
  const { running, queued, history: past, interrupted } = await api.jobs();
  root.innerHTML = html`
    <div class="page-header"><div><h1>Jobs</h1><p>Discovery, scoring, AI checks and sending run in the background, side by side when they can. Start as many as you like: the rest wait in the queue.</p></div></div>
    <div id="interrupted">${interruptedSection(interrupted)}</div>
    <div id="running">${runningSection(running)}</div>
    <div id="queued">${queuedSection(queued)}</div>
    <div class="card flush">
      <div class="card-head"><div><h2>Finished</h2></div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Job</th><th>Status</th><th>Started</th><th>Took</th><th>Result</th></tr></thead>
        <tbody>${history(past)}</tbody>
      </table></div>
    </div>`.toString();

  for (const log of root.querySelectorAll('.log')) log.scrollTop = log.scrollHeight;

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action } = button.dataset;
    withBusy(button, async () => {
      if (action === 'cancel') {
        await api.cancelJob(button.dataset.id);
        toast(button.textContent.trim() === 'Remove' ? 'Removed from the queue' : 'Cancelling after the current step…');
      }
      if (action === 'resume') {
        const { resumed } = await api.resumeInterrupted();
        toast(resumed.length ? `Resumed: ${resumed.join(', ')}` : 'Nothing to resume', 'success');
        window.dispatchEvent(new CustomEvent('job:started'));
        root.querySelector('#interrupted').innerHTML = '';
      }
      if (action === 'dismiss') {
        await api.dismissInterrupted();
        root.querySelector('#interrupted').innerHTML = '';
      }
    });
  };
}

/** Live-updates the running and queued jobs without re-rendering the page (called by the app shell). */
export function update(root, { running, queued, interrupted }) {
  const container = root.querySelector('#running');
  if (!container) return;
  const stopped = root.querySelector('#interrupted');
  if (stopped && !stopped.contains(document.activeElement)) stopped.innerHTML = interruptedSection(interrupted).toString();
  // Keep each log where the reader left it: pinned to the bottom unless they scrolled up.
  const pinned = new Map(
    [...root.querySelectorAll('.log')].map((log) => [log.dataset.log, log.scrollTop + log.clientHeight >= log.scrollHeight - 20]),
  );
  const offsets = new Map([...root.querySelectorAll('.log')].map((log) => [log.dataset.log, log.scrollTop]));
  container.innerHTML = runningSection(running).toString();
  root.querySelector('#queued').innerHTML = queuedSection(queued).toString();
  for (const log of root.querySelectorAll('.log')) {
    log.scrollTop = pinned.get(log.dataset.log) === false ? (offsets.get(log.dataset.log) ?? 0) : log.scrollHeight;
  }
}
