import { api } from '../api.js';
import { fmt, html, progressBar, statusPill, toast, withBusy } from '../ui.js';

function summary(job) {
  const r = job.result;
  if (!r) return job.error ?? '';
  if (Array.isArray(r)) {
    const created = r.reduce((sum, row) => sum + row.created, 0);
    return `${fmt.number(created)} new companies`;
  }
  if (typeof r.byOllama === 'number') {
    return `${fmt.number(r.companies)} companies: ${fmt.number(r.byOllama)} by Ollama, ${fmt.number(r.byFallback)} rule-based` +
      (r.autoApproved ? `, ${fmt.number(r.autoApproved)} auto-approved` : '');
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
  if (typeof r.notSoftware === 'number') {
    return `${fmt.number(r.checked)} checked: ${fmt.number(r.software)} software, ${fmt.number(r.notSoftware)} not, ${fmt.number(r.unclear)} unclear` +
      (r.failed ? `, ${fmt.number(r.failed)} failed` : '');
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
};

function runningCard(job) {
  const { done, total } = job.progress;
  const percent = total ? Math.floor((done / total) * 100) : 0;
  return html`
    <div class="card job-card" data-job="${job.id}">
      <div class="job-card-head">
        <div class="grow">
          <h2>${job.label}</h2>
          <div class="muted small">
            <span class="lane">${LANE_LABEL[job.type] ?? ''}</span>
            Started ${fmt.ago(job.startedAt)} · running ${fmt.duration(job.startedAt)}
          </div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="cancel" data-id="${job.id}">Cancel</button>
      </div>
      ${progressBar(done, total)}
      <div class="muted small">${total ? `${fmt.number(done)} of ${fmt.number(total)} · ${percent}%` : 'Starting…'}</div>
      <div class="log" data-log="${job.id}">${job.events.map((e) => html`<div class="${e.level}">${new Date(e.at).toLocaleTimeString()}  ${e.message}</div>`)}</div>
    </div>`;
}

function runningSection(running) {
  if (running.length === 0) {
    return html`<div class="card"><h2>Running now</h2><p class="muted">Nothing is running. Start discovery or scoring from the Overview or Cities page, or opening lines from the Review page.</p></div>`;
  }
  return html`${running.map(runningCard)}`;
}

function queuedSection(queued) {
  if (queued.length === 0) return html``;
  return html`
    <div class="card">
      <h2>Queued <span class="count">${queued.length}</span></h2>
      <p class="muted small">Each starts as soon as the job ahead of it in the same lane (web, AI or mail) finishes; different lanes run at the same time.</p>
      <ul class="queue">
        ${queued.map(
          (job, index) => html`<li>
            <span class="queue-pos">${index + 1}</span>
            <div class="grow"><strong>${job.label}</strong><div class="muted small"><span class="lane">${LANE_LABEL[job.type] ?? ''}</span> queued ${fmt.ago(job.queuedAt)}</div></div>
            <button class="btn btn-sm" data-action="cancel" data-id="${job.id}">Remove</button>
          </li>`,
        )}
      </ul>
    </div>`;
}

function history(jobs) {
  if (jobs.length === 0) return html`<tr><td colspan="5" class="empty">No finished jobs yet.</td></tr>`;
  return jobs.map(
    (job) => html`<tr>
      <td><strong>${job.label}</strong></td>
      <td>${statusPill(job.status)}</td>
      <td>${job.startedAt ? fmt.date(job.startedAt) : '—'}</td>
      <td>${job.startedAt ? fmt.duration(job.startedAt, job.finishedAt) : '—'}</td>
      <td class="small">${summary(job)}</td>
    </tr>`,
  );
}

export async function render(root) {
  const { running, queued, history: past } = await api.jobs();
  root.innerHTML = html`
    <div class="page-header"><div><h1>Jobs</h1><p class="muted">Discovery, scoring, AI checks and sending run in the background, side by side when they can. Start as many as you like: the rest wait in the queue.</p></div></div>
    <div id="running">${runningSection(running)}</div>
    <div id="queued">${queuedSection(queued)}</div>
    <div class="card flush">
      <div class="table-wrap"><table>
        <thead><tr><th>Finished job</th><th>Status</th><th>Started</th><th>Took</th><th>Result</th></tr></thead>
        <tbody>${history(past)}</tbody>
      </table></div>
    </div>`.toString();

  for (const log of root.querySelectorAll('.log')) log.scrollTop = log.scrollHeight;

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action="cancel"]');
    if (!button) return;
    withBusy(button, async () => {
      await api.cancelJob(button.dataset.id);
      toast(button.textContent.trim() === 'Remove' ? 'Removed from the queue' : 'Cancelling after the current step…');
    });
  };
}

/** Live-updates the running and queued jobs without re-rendering the page (called by the app shell). */
export function update(root, { running, queued }) {
  const container = root.querySelector('#running');
  if (!container) return;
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
