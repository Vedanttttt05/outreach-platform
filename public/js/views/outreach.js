import { startJob } from '../actions.js';
import { api } from '../api.js';
import { fmt, html, scoreBadge, statusPill, withBusy } from '../ui.js';
import { showCompany } from './companies.js';

const DEFAULTS = { view: 'active', q: '', page: '1' };
const TABS = [
  { id: 'active', label: 'Waiting for a reply', statuses: ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2'] },
  { id: 'replied', label: 'Replied', statuses: ['REPLIED', 'UNSUBSCRIBED'] },
  { id: 'bounced', label: 'Bounced', statuses: ['BOUNCED'] },
];
const STEP = { INITIAL: 'First email', FOLLOWUP_1: 'Follow-up 1', FOLLOWUP_2: 'Follow-up 2' };
const EVENT = { REPLY: ['reply', 'conf-high'], OPT_OUT: ['asked to stop', 'status-unsubscribed'], BOUNCE: ['bounce', 'status-bounced'], AUTO_REPLY: ['automatic reply', 'conf-medium'] };

function readFilters(params) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, params.get(key) ?? value]));
}

function writeFilters(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value !== DEFAULTS[key]));
  history.replaceState(null, '', `#/outreach${params.size ? `?${params}` : ''}`);
}

const count = (status, statuses) => statuses.reduce((sum, s) => sum + (status.counts[s] ?? 0), 0);

function banners(status) {
  return html`
    ${status.dryRun
      ? html`<div class="banner banner-warn"><div><strong>Dry run.</strong> DRY_RUN=true in .env: “Send” writes each email to <code>logs/dry-run.log</code>
          and changes nothing, so you can read exactly what would go out. Set <code>DRY_RUN=false</code> and restart the UI to send for real.</div></div>`
      : html`<div class="banner"><div><strong>Live.</strong> Emails go out from ${status.sender} through Gmail.</div></div>`}
    ${status.setupIssues.length
      ? html`<div class="banner ${status.dryRun ? 'banner-warn' : 'banner-error'}"><div><strong>Fix before sending for real:</strong>
          <ul>${status.setupIssues.map((issue) => html`<li>${issue}</li>`)}</ul></div></div>`
      : ''}
    ${status.bounceProblem ? html`<div class="banner banner-error"><div><strong>Sending is paused.</strong> ${status.bounceProblem}</div></div>` : ''}`;
}

function stats(status) {
  return html`
    <div class="stats">
      <div class="stat"><div class="value">${status.sentToday}<span class="muted small"> / ${status.dailyLimit}</span></div><div class="label">Sent today</div></div>
      <div class="stat"><div class="value">${fmt.number(status.readyToSend)}</div><div class="label">Approved, ready to send${status.waiting ? ` (+${status.waiting} waiting)` : ''}</div></div>
      <div class="stat"><div class="value">${fmt.number(status.followupsDue)}</div><div class="label">Follow-ups due</div></div>
      <div class="stat"><div class="value">${fmt.number(count(status, TABS[0].statuses))}</div><div class="label">Waiting for a reply</div></div>
      <div class="stat"><div class="value">${fmt.number(count(status, TABS[1].statuses))}</div><div class="label">Replied</div></div>
      <div class="stat"><div class="value">${fmt.number(count(status, TABS[2].statuses))}</div><div class="label">Bounced</div></div>
    </div>`;
}

function actions(status) {
  const blocked = !status.dryRun && (status.setupIssues.length > 0 || status.bounceProblem);
  const left = Math.max(0, status.dailyLimit - status.sentToday);
  const [minDelay, maxDelay] = status.delaySec.map((s) => Math.round(s / 60));
  return html`
    <div class="card">
      <h2>Send</h2>
      <p class="muted small">
        Each run checks the inbox first (anyone who replied or bounced gets no follow-up), sends due follow-ups, then first emails to approved leads:
        best companies first, one contact per company, ${minDelay}–${maxDelay} minutes apart, at most ${status.dailyLimit} a day,
        only ${status.sendWindow?.label ?? "in sending hours"} (dry runs any time).
        Follow-ups go ${status.followupDays[0]} days after the first email and ${status.followupDays[1]} days after that, in the same thread.
      </p>
      <div class="actions">
        <button class="btn btn-primary" data-action="send" ${blocked || left === 0 ? 'disabled' : ''}>${status.dryRun ? 'Dry run' : 'Send'}</button>
        <label class="small">up to <input type="number" name="limit" min="1" max="${status.dailyLimit}" value="${Math.min(left || status.dailyLimit, status.dailyLimit)}" style="width:70px"> emails</label>
        <button class="btn" data-action="followups" ${blocked || status.followupsDue === 0 ? 'disabled' : ''}>Only follow-ups (${status.followupsDue})</button>
        <button class="btn" data-action="inbox" ${status.mailConfigured ? '' : 'disabled'} title="${status.mailConfigured ? 'Record replies and bounces now' : 'Needs GMAIL_USER and GMAIL_APP_PASSWORD in .env'}">Check inbox</button>
      </div>
      ${left === 0 ? html`<p class="small muted">Today's limit is used up; the rest goes out tomorrow.</p>` : ''}
      ${!status.dryRun && status.sendWindow?.closed ? html`<p class="small muted">Outside sending hours: a run now only checks the inbox. ${status.sendWindow.closed}</p>` : ''}
    </div>`;
}

function tabs(status, filters) {
  return html`<div class="tabs">${TABS.map(
    (tab) => html`<button class="tab ${filters.view === tab.id ? 'active' : ''}" data-view="${tab.id}">${tab.label} <span class="count">${fmt.number(count(status, tab.statuses))}</span></button>`,
  )}</div>`;
}

function eventLine(event) {
  if (!event) return '';
  const [label, cls] = EVENT[event.type] ?? [event.type, ''];
  return html`<div class="small"><span class="pill ${cls}">${label}</span> <span class="muted">${fmt.ago(event.receivedAt)}</span> ${event.snippet ?? ''}</div>`;
}

function row(lead, view, minScore) {
  const c = lead.company;
  const sent = lead.emails.map((e) => `${STEP[e.type]}: ${new Date(e.sentAt).toLocaleDateString()}`).join(' · ');
  const next = lead.nextFollowupAt
    ? new Date(lead.nextFollowupAt) <= new Date()
      ? html`<span class="pill conf-medium">due now</span>`
      : new Date(lead.nextFollowupAt).toLocaleDateString()
    : '—';
  return html`<tr>
    <td>${c ? scoreBadge(c.score, minScore) : ''}</td>
    <td>
      ${c ? html`<a href="#" class="company-name" data-company="${c.id}">${c.name}</a>` : '(no company)'}
      <div class="muted small">${lead.email}${lead.name ? ` · ${lead.name}` : ''}${c?.city ? ` · ${c.city}` : ''}</div>
      ${eventLine(lead.latestEvent)}
    </td>
    <td>${statusPill(lead.status)}</td>
    <td class="small">${sent || '—'}</td>
    ${view === 'active' ? html`<td class="small">${next}</td>` : ''}
  </tr>`;
}

function table(data, view) {
  const columns = view === 'active' ? 5 : 4;
  return html`
    <table>
      <thead><tr><th></th><th>Company · contact</th><th>Status</th><th>Sent</th>${view === 'active' ? html`<th>Next follow-up</th>` : ''}</tr></thead>
      <tbody>${data.items.length
        ? data.items.map((lead) => row(lead, view, data.minScore))
        : html`<tr><td colspan="${columns}" class="empty">${view === 'active' ? 'No emails sent yet.' : 'Nothing here yet.'}</td></tr>`}</tbody>
    </table>`;
}

function pager(data) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return html`
    <span class="muted">${fmt.number(data.total)} contacts · page ${data.page} of ${pages}</span>
    <div class="actions">
      <button class="btn btn-sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>← Previous</button>
      <button class="btn btn-sm" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>Next →</button>
    </div>`;
}

function activity(events) {
  if (events.length === 0) return html`<p class="muted small">Replies, automatic answers and bounces show up here after an inbox check.</p>`;
  return html`<ul class="activity">${events.map(
    (e) => html`<li>${eventLine(e)}<div class="muted small">${e.lead.company?.name ?? ''} · ${e.lead.email}</div></li>`,
  )}</ul>`;
}

export async function render(root, params) {
  const filters = readFilters(params);
  const [status, events] = await Promise.all([api.outreachStatus(), api.outreachEvents()]);

  root.innerHTML = html`
    <div class="outreach-page">
      <div class="page-header">
        <div>
          <h1>Outreach</h1>
          <p class="muted">Send approved emails, follow up, and see who replied. Approve emails on the <a href="#/review">Review</a> page first.</p>
        </div>
      </div>
      ${banners(status)}
      ${stats(status)}
      <div class="grid grid-2">
        ${actions(status)}
        <div class="card"><h2>Inbox activity</h2>${activity(events)}</div>
      </div>
      <div id="outreach-tabs">${tabs(status, filters)}</div>
      <div class="filters"><input type="search" name="q" placeholder="Search company or email" value="${filters.q}"></div>
      <div class="card flush">
        <div class="table-wrap" id="outreach-table"><p class="empty">Loading…</p></div>
        <div class="pager" id="outreach-pager"></div>
      </div>
    </div>`.toString();

  const page = root.querySelector('.outreach-page');
  const tableEl = page.querySelector('#outreach-table');
  const pagerEl = page.querySelector('#outreach-pager');
  let requestId = 0;

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    try {
      const data = await api.outreachLeads(filters);
      if (current !== requestId) return;
      tableEl.innerHTML = table(data, filters.view).toString();
      pagerEl.innerHTML = pager(data).toString();
      pagerEl.hidden = data.total <= data.pageSize;
    } catch (error) {
      tableEl.innerHTML = html`<p class="empty">${error.message}</p>`.toString();
    }
  };

  page.addEventListener('input', (event) => {
    if (event.target.name !== 'q') return;
    filters.q = event.target.value;
    filters.page = '1';
    clearTimeout(page.debounce);
    page.debounce = setTimeout(load, 300);
  });

  page.addEventListener('click', (event) => {
    const tab = event.target.closest('button[data-view]');
    if (tab) {
      filters.view = tab.dataset.view;
      filters.page = '1';
      page.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      load();
      return;
    }
    const pageButton = event.target.closest('button[data-page]');
    if (pageButton) {
      filters.page = pageButton.dataset.page;
      load();
      return;
    }
    const company = event.target.closest('[data-company]');
    if (company) {
      event.preventDefault();
      withBusy(null, () => showCompany(company.dataset.company));
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    withBusy(button, async () => {
      const limit = Number(page.querySelector('input[name="limit"]').value) || undefined;
      if (button.dataset.action === 'send') await startJob({ type: 'send', limit });
      if (button.dataset.action === 'followups') await startJob({ type: 'send', followupsOnly: true, limit });
      if (button.dataset.action === 'inbox') await startJob({ type: 'inbox' });
    });
  });

  await load();
}
