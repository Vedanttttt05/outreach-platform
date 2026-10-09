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

function currentJob(job) {
  if (!job) return html`<div class="card"><h2>Running now</h2><p class="muted">Nothing is running. Start discovery or scoring from the Overview or Cities page, or opening lines from the Review page.</p></div>`;
  const { done, total } = job.progress;
  return html`
    <div class="card">
      <div class="page-header" style="margin-bottom:8px">
        <div><h2 style="margin:0">${job.label}</h2><div class="muted small">Started ${fmt.ago(job.startedAt)} · ${fmt.duration(job.startedAt)}</div></div>
        <button class="btn btn-danger" data-action="cancel" data-id="${job.id}">Cancel</button>
      </div>
      ${progressBar(done, total)}
      <div class="muted small">${total ? `${fmt.number(done)} of ${fmt.number(total)}` : 'Starting…'}</div>
      <h3>Activity</h3>
      <div class="log" id="job-log">${job.events.map((e) => html`<div class="${e.level}">${new Date(e.at).toLocaleTimeString()}  ${e.message}</div>`)}</div>
    </div>`;
}

function history(jobs) {
  if (jobs.length === 0) return html`<tr><td colspan="5" class="empty">No finished jobs yet.</td></tr>`;
  return jobs.map(
    (job) => html`<tr>
      <td><strong>${job.label}</strong></td>
      <td>${statusPill(job.status)}</td>
      <td>${fmt.date(job.startedAt)}</td>
      <td>${fmt.duration(job.startedAt, job.finishedAt)}</td>
      <td class="small">${summary(job)}</td>
    </tr>`,
  );
}

export async function render(root) {
  const { current, history: past } = await api.jobs();
  root.innerHTML = html`
    <div class="page-header"><div><h1>Jobs</h1><p class="muted">Discovery, scoring and opening lines run in the background; you can keep using the app.</p></div></div>
    <div id="current">${currentJob(current)}</div>
    <div class="card flush">
      <div class="table-wrap"><table>
        <thead><tr><th>Job</th><th>Status</th><th>Started</th><th>Took</th><th>Result</th></tr></thead>
        <tbody>${history(past)}</tbody>
      </table></div>
    </div>`.toString();

  const log = root.querySelector('#job-log');
  if (log) log.scrollTop = log.scrollHeight;

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action="cancel"]');
    if (!button) return;
    withBusy(button, async () => {
      await api.cancelJob(button.dataset.id);
      toast('Cancelling after the current step…');
    });
  };
}

/** Live-updates the running job card without re-rendering the page (called by the app shell). */
export function update(root, job) {
  const container = root.querySelector('#current');
  if (!container) return;
  const log = root.querySelector('#job-log');
  const atBottom = !log || log.scrollTop + log.clientHeight >= log.scrollHeight - 20;
  container.innerHTML = currentJob(job).toString();
  const newLog = root.querySelector('#job-log');
  if (newLog && atBottom) newLog.scrollTop = newLog.scrollHeight;
}
