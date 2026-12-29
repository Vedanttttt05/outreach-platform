import { startJob } from '../actions.js';
import { api } from '../api.js';
import { autopilotSwitch, emptyState, fmt, html, icon, loading, pagerBar, progressBar, scoreBadge, statusPill, toast, withBusy } from '../ui.js';
import { closedBadge, hasShutDown, showCompany } from './companies.js';
import { showConversations } from './conversations.js';

const DEFAULTS = { view: 'active', q: '', page: '1' };
const TABS = [
  { id: 'active', label: 'Waiting for a reply', statuses: ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2'] },
  { id: 'replied', label: 'Replied', statuses: ['REPLIED', 'UNSUBSCRIBED'] },
  { id: 'bounced', label: 'Bounced', statuses: ['BOUNCED'] },
];
const STEP = { INITIAL: 'First email', FOLLOWUP_1: 'Follow-up 1', FOLLOWUP_2: 'Follow-up 2' };
const EVENT = {
  REPLY: ['reply', 'conf-high', 'reply', 'tone-good'],
  OPT_OUT: ['asked to stop', 'status-unsubscribed', 'ban', 'tone-bad'],
  BOUNCE: ['bounce', 'status-bounced', 'alert', 'tone-bad'],
  AUTO_REPLY: ['automatic reply', 'conf-medium', 'inbox', 'tone-accent'],
};

function readFilters(params) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, params.get(key) ?? value]));
}

function writeFilters(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value !== DEFAULTS[key]));
  history.replaceState(null, '', `#/outreach${params.size ? `?${params}` : ''}`);
}

/** Emails that aren't settled (services/unsettled.ts): what happened, and what you can do about it. */
const UNSETTLED = {
  stuck: { pill: ['holds up the others', 'status-failed'], tone: 'tone-bad' },
  unknown: { pill: ['may have gone out', 'conf-low'], tone: 'tone-warn' },
  failed: { pill: ['didn’t go out', 'status-failed'], tone: 'tone-bad' },
};
const SETTLED = { sent: 'Recorded as sent', resend: 'It goes out as soon as sending allows it' };

const count = (status, statuses) => statuses.reduce((sum, s) => sum + (status.counts[s] ?? 0), 0);

function banners(status, pilot) {
  return html`
    ${pilot?.sendingPaused
      ? html`<div class="banner banner-warn">${icon('pause')}<div><strong>Sending is paused.</strong> No email goes out, from the autopilot or from Send now, until you resume. Inbox checks and everything else carry on.</div>
          <div class="actions"><button class="btn btn-primary btn-sm" data-pause="resume">${icon('play')}Resume sending</button></div></div>`
      : ''}
    ${status.outboxPaused
      ? html`<div class="banner banner-error">${icon('alert')}<div><strong>Sending has stopped.</strong> ${status.outboxPaused}</div>
          <div class="actions"><button class="btn btn-primary btn-sm" data-action="resume">${icon('play')}Resume sending</button></div></div>`
      : ''}
    ${status.dryRun
      ? html`<div class="banner banner-warn">${icon('info')}<div><strong>Dry run.</strong> “Dry run” writes each email to <code>logs/dry-run.log</code>
          and changes nothing, so you can read exactly what would go out. Switch on real sending on the <a href="#/setup">Setup page</a>.</div></div>`
      : html`<div class="banner banner-quiet">${icon('send')}<div><strong>Live.</strong> Emails go out from ${status.sender} through Gmail.</div></div>`}
    ${status.setupIssues.length
      ? html`<div class="banner ${status.dryRun ? 'banner-warn' : 'banner-error'}">${icon('alert')}<div><strong>Fix before sending for real:</strong>
          <ul>${status.setupIssues.map((issue) => html`<li>${issue}</li>`)}</ul></div></div>`
      : ''}
    ${status.bounceProblem ? html`<div class="banner banner-error">${icon('alert')}<div><strong>Sending is paused.</strong> ${status.bounceProblem}</div></div>` : ''}
    ${!status.bounceProblem && status.bounceNote ? html`<div class="banner banner-warn">${icon('alert')}<div><strong>Confirmed mailboxes only.</strong> ${status.bounceNote}</div></div>` : ''}`;
}

const emailTo = (email) => `${STEP[email.type]} to ${email.name ?? email.to}${email.company ? ` at ${email.company.name}` : ''}`;

/** Emails only you can settle: they may have gone out, or failed. */
function needYou(status) {
  const emails = (status.unsettled ?? []).filter((email) => email.state !== 'waiting');
  if (emails.length === 0) return '';
  const button = (email, answer, label) => html`<button class="btn btn-sm" data-settle="${answer}" data-email="${email.id}">${label}</button>`;
  return html`
    <div class="card need-you">
      <div class="card-head"><div><h2>Emails that need you</h2><p>Until you decide, nobody else at ${emails.length === 1 ? 'this company' : 'these companies'} gets an email.</p></div></div>
      <ul class="today-list">${emails.map((email) => {
        const { pill: [label, cls], tone } = UNSETTLED[email.state];
        return html`<li>
          <span class="label-icon ${tone}">${icon('alert')}</span>
          <div class="grow">
            <div class="today-title">${emailTo(email)} <span class="pill ${cls}">${label}</span></div>
            <div class="muted small">${email.name ? `${email.to} · ` : ''}${email.detail}${email.state === 'failed' && email.type === 'INITIAL' ? html` To drop it instead, reject the contact on the <a href="#/review?view=ready">Review page</a>.` : ''}</div>
          </div>
          <div class="actions">
            ${email.state === 'unknown' ? button(email, 'sent', 'It was sent') : ''}
            ${email.state === 'stuck' ? button(email, 'resend', 'Send it anyway') : email.resendAsked ? '' : button(email, 'resend', 'Resend')}
          </div>
        </li>`;
      })}</ul>
    </div>`;
}

/** Why approved contacts wait: their company has shut down, a conversation with it, another one like it, or a mailbox nobody confirmed. */
function waitingTitle(status) {
  const busy = status.waiting - status.unconfirmed - status.closed - status.wrongType - status.sameDomain;
  return [
    status.closed ? `${status.closed} because their company’s website says it has shut down (see the Review page)` : '',
    busy > 0 ? `${busy} because their company already has a conversation going` : '',
    status.unconfirmed ? `${status.unconfirmed} because their mail server didn’t confirm the mailbox (only confirmed ones get a first email)` : '',
    status.sameDomain ? `${status.sameDomain} because another company with the same email domain comes first (see the Review page)` : '',
    status.wrongType ? `${status.wrongType} because of what they are: agencies, unclear or too big (“Who to email” on the Setup page)` : '',
  ].filter(Boolean).join('; ');
}

function stats(status) {
  const kpi = (iconName, tone, label, value, sub = '') =>
    html`<div class="kpi"><div class="label"><span class="label-icon ${tone}">${icon(iconName)}</span>${label}</div><div class="value">${value}</div>${sub}</div>`;
  return html`
    <div class="kpis">
      ${kpi('send', 'tone-accent', 'First emails today', html`${status.sentToday}<span class="of">/ ${status.dailyLimit}</span>`, html`${progressBar(status.sentToday, status.dailyLimit)}<div class="sub" title="Companies you added have their own daily limit (PICKS_DAILY_LIMIT), on top">+${status.picks.sentToday} / ${status.picks.dailyLimit} to companies you added</div>`)}
      ${kpi('checkSquare', '', 'Ready to send', fmt.number(status.readyToSend), status.waiting ? html`<div class="sub" title="${waitingTitle(status)}">+${status.waiting} waiting</div>` : '')}
      ${kpi('clock', '', 'Follow-ups due', fmt.number(status.followupsDue), html`<div class="sub" title="Follow-ups have their own daily limit (FOLLOWUP_DAILY_LIMIT)">${status.followups.sentToday} / ${status.followups.dailyLimit} sent today</div>${status.followupsHeld ? html`<div class="sub" title="Their companies are agencies, unclear or too big (“Who to email” on the Setup page). Nothing goes to them.">+${fmt.number(status.followupsHeld)} on hold</div>` : ''}`)}
      ${kpi('mail', '', 'Waiting for a reply', fmt.number(count(status, TABS[0].statuses)))}
      ${kpi('reply', 'tone-good', 'Replied', fmt.number(count(status, TABS[1].statuses)))}
      ${kpi('alert', 'tone-bad', 'Bounced', fmt.number(count(status, TABS[2].statuses)))}
    </div>`;
}

/** The autopilot: its switch, when it does each step, and what it did lately. */
function autopilotCard(pilot, status) {
  if (!pilot) return '';
  const { send, inbox, refresh, upkeep } = pilot;
  return html`
    <div class="card autopilot">
      <div class="card-head">
        <div><h2>Autopilot</h2><p>While this UI runs it sends approved emails and due follow-ups every sending day, checks the inbox every ${inbox.everyHours} hours, keeps AI checks and opening lines up to date daily, and finds new companies every week. Start it with Windows: <code>npm run autostart -- on</code>.</p></div>
        ${autopilotSwitch(pilot.enabled)}
      </div>
      ${send.problem && !pilot.sendingPaused && !status.outboxPaused ? html`<div class="banner banner-warn">${icon('alert')}<div>${send.problem}</div></div>` : ''}
      ${pilot.enabled
        ? html`<dl class="kv">
            <dt>Next emails</dt><dd>${pilot.sendingPaused ? 'paused' : send.problem ? '—' : html`<strong>${send.nextLabel}</strong>, up to ${send.dailyLimit} first emails${send.picksWaiting ? ` (plus ${send.picksDailyLimit} to companies you added)` : ''} and ${send.followupsDailyLimit} follow-ups that day: ${fmt.number(send.followupsDue)} follow-ups due and ${fmt.number(send.readyToSend)} approved`}${send.note ? html`<div class="muted small">${send.note}</div>` : ''}</dd>
            <dt>Inbox</dt><dd>${inbox.mailReady === false
              ? html`<span class="warn-text">Gmail isn't connected, so replies can't be read: do it on the <a href="#/setup">Setup page</a></span>`
              : `${inbox.lastAt ? `looked ${fmt.ago(inbox.lastAt)}` : 'not looked at yet'} · ${fmt.number(inbox.awaitingReply)} waiting for a reply`}</dd>
            <dt>AI check and lines</dt><dd>${upkeep.problem ? html`<span class="warn-text">${upkeep.problem}</span>` : upkeep.lastAt ? `brought up to date ${fmt.ago(upkeep.lastAt)}` : 'starts shortly'}</dd>
            <dt>New companies</dt><dd>${refresh.lastAt ? `last looked ${fmt.ago(refresh.lastAt)}` : 'first look starts shortly'} · weekly</dd>
          </dl>`
        : ''}
      ${pilot.events.length
        ? html`<details class="explain"><summary>${icon('chevronRight')}What it did lately</summary>
            <ul class="activity">${pilot.events.map((e) => html`<li><span class="label-icon tone-accent">${icon('zap')}</span><div>${e.message}<div class="muted small">${fmt.ago(e.at)}</div></div></li>`)}</ul>
          </details>`
        : ''}
    </div>`;
}

function actions(status, paused) {
  const elsewhere = !status.dryRun && status.sendsHere === false;
  const blocked = paused || elsewhere || (!status.dryRun && (status.setupIssues.length > 0 || status.bounceProblem || status.outboxPaused));
  const next = (status.unsettled ?? []).filter((email) => email.state === 'waiting');
  const { picks } = status;
  const most = status.togetherLimit + picks.dailyLimit;
  const left = Math.min(status.left.found + status.left.followups, Math.max(0, status.togetherLimit - status.sentToday - status.followups.sentToday)) + status.left.yours;
  const [minDelay, maxDelay] = status.delaySec.map((s) => Math.round(s / 60));
  return html`
    <div class="card">
      <div class="card-head"><div><h2>Send now</h2><p>The same as the autopilot's run, right away: checks the inbox, then sends due follow-ups and first emails to approved leads by turns: companies you added first, then the best of the rest.</p></div></div>
      <div class="send-row">
        <button class="btn btn-primary" data-action="send" ${blocked || left === 0 ? 'disabled' : ''}>${icon('send')}${status.dryRun ? 'Dry run' : 'Send'}</button>
        <label>up to <input type="number" name="limit" min="1" max="${most}" value="${Math.min(left || most, most)}"> emails</label>
        <button class="btn" data-action="followups" ${blocked || status.followupsDue === 0 || status.left.followups === 0 ? 'disabled' : ''}>Only follow-ups (${status.followupsDue})</button>
        <button class="btn" data-action="inbox" ${status.mailConfigured ? '' : 'disabled'} title="${status.mailConfigured ? 'Record replies and bounces now' : 'Connect Gmail on the Setup page first'}">${icon('inbox')}Check inbox</button>
      </div>
      ${paused || (!status.dryRun && status.outboxPaused) ? html`<p class="small muted">Sending is ${paused ? 'paused' : 'stopped'}: resume it at the top of this page to send.</p>` : ''}
      ${elsewhere ? html`<p class="small muted">Another computer sends your emails: AUTOPILOT_TASKS in .env leaves “send” out on this one.</p>` : ''}
      ${next.map((email) => html`<p class="small muted">${emailTo(email)}: ${email.detail}</p>`)}
      ${left === 0 ? html`<p class="small muted">Today's limits are used up; the rest goes out tomorrow.</p>` : ''}
      ${status.warmup ? html`<p class="small muted warmup-note" title="SEND_WARMUP in .env">${icon('info')}${status.warmup}</p>` : ''}
      ${!status.dryRun && status.sendWindow?.closed ? html`<p class="small muted">Outside sending hours: a run now only checks the inbox. ${status.sendWindow.closed}</p>` : ''}
      <details class="explain">
        <summary>${icon('chevronRight')}How sending works</summary>
        <p>Each run checks the inbox first (anyone who replied or bounced gets no follow-up), then sends due follow-ups and first emails to approved leads by turns:
          companies you added first, then the best of the rest, one contact per company, ${minDelay}–${maxDelay} minutes apart,
          at most ${status.dailyLimit} first emails a day to the companies found for you plus ${picks.dailyLimit} to companies you added, and ${status.followups.dailyLimit} follow-ups,
          only ${status.sendWindow?.label ?? 'in sending hours'} (dry runs any time).
          Follow-ups go ${status.followupDays[0]} days after the first email and ${status.followupDays[1]} days after that, in the same thread.</p>
      </details>
    </div>`;
}

function tabs(status, filters) {
  return html`<div class="tabs">${TABS.map(
    (tab) => html`<button class="tab ${filters.view === tab.id ? 'active' : ''}" data-view="${tab.id}">${tab.label} <span class="count">${fmt.number(tab.id === 'replied' ? status.conversations : count(status, tab.statuses))}</span></button>`,
  )}</div>`;
}

function eventLine(event) {
  if (!event) return '';
  const [label, cls] = EVENT[event.type] ?? [event.type, ''];
  return html`<div class="event-line"><span class="pill ${cls}">${label}</span> <span class="muted">${fmt.ago(event.receivedAt)}</span> ${event.snippet ?? ''}</div>`;
}

/** Why the next follow-up stays put ("Who to email" on the Setup page). */
const FOLLOWUP_HOLDS = {
  agency: 'It works for clients, and you email product companies only.',
  unclear: 'It isn’t clear whether it’s a product company. Click its name to say what it is.',
  not_fit: 'It’s in another line of business and isn’t hiring.',
  large: 'It’s too big to answer a cold email.',
};
const FOLLOWUP_HOLD_LABELS = { agency: 'agency', unclear: 'unclear', not_fit: 'other business', large: 'too big' };

function row(lead, view, minScore) {
  const c = lead.company;
  const sent = lead.emails.map((e) => `${STEP[e.type]}: ${new Date(e.sentAt).toLocaleDateString()}`).join(' · ');
  const next = c && lead.nextFollowupAt && hasShutDown(c)
    ? html`<span class="muted">none</span> ${closedBadge(c)}`
    : lead.followupHold
    ? html`<span class="muted" title="${FOLLOWUP_HOLDS[lead.followupHold]}">on hold: ${FOLLOWUP_HOLD_LABELS[lead.followupHold]}</span>`
    : lead.nextFollowupAt
    ? new Date(lead.nextFollowupAt) <= new Date()
      ? html`<span class="pill conf-medium">due now</span>`
      : new Date(lead.nextFollowupAt).toLocaleDateString()
    : '—';
  return html`<tr>
    <td>${c ? scoreBadge(c.score, minScore) : ''}</td>
    <td>
      ${c ? html`<a href="#" class="company-name" data-company="${c.id}">${c.name}</a>` : '(no company)'}
      <div class="sub-line">${lead.email}${lead.name ? ` · ${lead.name}` : ''}${c?.city ? ` · ${c.city}` : ''}</div>
      ${eventLine(lead.latestEvent)}
    </td>
    <td>${statusPill(lead.status)}</td>
    <td class="small">${sent || '—'}</td>
    ${view === 'active' ? html`<td class="small">${next}<div><button class="btn btn-sm" data-replied="${lead.id}" title="They got back to you another way (a call, LinkedIn): no more follow-ups to this company">${icon('reply')}They replied</button>${c && lead.followupHold && lead.followupHold !== 'large' && !hasShutDown(c) ? html`<button class="btn btn-sm btn-ghost" data-anyway="${c.id}" title="This company only: its follow-ups go on, whatever it is">Follow up anyway</button>` : ''}</div></td>` : ''}
  </tr>`;
}

const EMPTY = {
  active: ['send', 'No emails sent yet', 'Approve emails on the Review page: the autopilot sends them on the next sending day, or use Send now above.'],
  bounced: ['alert', 'No bounces', 'Addresses that bounce are listed here and never emailed again.'],
};

function table(data, view) {
  const columns = view === 'active' ? 5 : 4;
  return html`
    <table>
      <thead><tr><th>Score</th><th>Company · contact</th><th>Status</th><th>Sent</th>${view === 'active' ? html`<th>Next follow-up</th>` : ''}</tr></thead>
      <tbody>${data.items.length
        ? data.items.map((lead) => row(lead, view, data.minScore))
        : html`<tr><td colspan="${columns}">${emptyState(...EMPTY[view])}</td></tr>`}</tbody>
    </table>`;
}

/** Reply rates by score, kind of contact, kind of company and opening line: where to aim next. */
function results(data) {
  if (!data) return '';
  const head = html`<div class="card-head"><div><h2>What gets replies</h2><p>${data.sent ? `${fmt.number(data.sent)} companies emailed so far.` : 'From the first emails on.'}</p></div></div>`;
  if (data.sent === 0) {
    return html`<div class="card">${head}<p class="muted small">After your first emails, this shows the reply rate by company score, kind of contact (a named person, HR, or info@), product companies versus client work, and who wrote the opening line. After about 100 emails it tells you where to aim: a higher MIN_SCORE, or only named contacts.</p></div>`;
  }
  return html`<div class="card">${head}
    <div class="results">${data.groups.map(
      (group) => html`<div class="bordered"><table class="mini-table">
        <thead><tr><th>${group.title}</th><th class="num">Sent</th><th class="num">Replied</th><th class="num">Rate</th></tr></thead>
        <tbody>${group.rows.map(
          (row) => html`<tr><td>${row.label}</td><td class="num">${fmt.number(row.sent)}</td><td class="num">${fmt.number(row.replied)}</td><td class="num"><strong>${fmt.percent(row.replied, row.sent)}</strong></td></tr>`,
        )}</tbody>
      </table></div>`,
    )}</div>
  </div>`;
}

function activity(events) {
  if (events.length === 0) {
    return html`<p class="muted small">Replies, automatic answers and bounces show up here after an inbox check.</p>`;
  }
  return html`<ul class="activity">${events.map((e) => {
    const [, , iconName, tone] = EVENT[e.type] ?? [e.type, '', 'mail', ''];
    return html`<li><span class="label-icon ${tone}">${icon(iconName)}</span><div>${eventLine(e)}<div class="muted small">${e.lead.company?.name ?? ''} · ${e.lead.email}</div></div></li>`;
  })}</ul>`;
}

export async function render(root, params) {
  const filters = readFilters(params);
  // Results came with a later server: an older one simply has no card.
  const [status, events, replyStats, pilot] = await Promise.all([
    api.outreachStatus(),
    api.outreachEvents(),
    api.outreachResults().catch(() => null),
    api.autopilot().catch(() => null),
  ]);

  root.innerHTML = html`
    <div class="outreach-page">
      <div class="page-header">
        <div>
          <h1>Outreach</h1>
          <p>Send approved emails, follow up, and see who replied. Approve emails on the <a href="#/review">Review</a> page first.</p>
        </div>
        ${pilot && !pilot.sendingPaused
          ? html`<div class="actions"><button class="btn" data-pause="pause" title="Stop all sending until you resume: the autopilot's runs, Send now, and a run under way (after the email it is on)">${icon('pause')}Pause sending</button></div>`
          : ''}
      </div>
      ${banners(status, pilot)}
      ${needYou(status)}
      ${stats(status)}
      ${autopilotCard(pilot, status)}
      <div class="grid grid-2">
        ${actions(status, Boolean(pilot?.sendingPaused))}
        <div class="card"><div class="card-head"><div><h2>Inbox activity</h2></div></div>${activity(events)}</div>
      </div>
      ${results(replyStats)}
      <div id="outreach-tabs">${tabs(status, filters)}</div>
      <div class="lead-list" id="conversations" hidden></div>
      <div class="toolbar" id="outreach-search"><input type="search" name="q" placeholder="Search company or email" value="${filters.q}"></div>
      <div class="card flush" id="outreach-list">
        <div class="table-wrap" id="outreach-table">${loading()}</div>
        <div class="pager" id="outreach-pager"></div>
      </div>
    </div>`.toString();

  const page = root.querySelector('.outreach-page');
  const tableEl = page.querySelector('#outreach-table');
  const pagerEl = page.querySelector('#outreach-pager');
  const talksEl = page.querySelector('#conversations');
  let requestId = 0;

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    const replied = filters.view === 'replied';
    talksEl.hidden = !replied;
    talksEl.dataset.view = filters.view;
    page.querySelector('#outreach-search').hidden = replied;
    page.querySelector('#outreach-list').hidden = replied;
    try {
      if (replied) {
        await showConversations(talksEl, status.sender);
        return;
      }
      const data = await api.outreachLeads(filters);
      if (current !== requestId) return;
      tableEl.innerHTML = table(data, filters.view).toString();
      pagerEl.innerHTML = pagerBar(data, ['contact', 'contacts']).toString();
      pagerEl.hidden = data.total <= data.pageSize;
    } catch (error) {
      (replied ? talksEl : tableEl).innerHTML = emptyState('alert', "Couldn't load contacts", error.message).toString();
    }
  };

  page.addEventListener('change', (event) => {
    if (!event.target.matches('input[data-action="autopilot"]')) return;
    const on = event.target.checked;
    withBusy(null, async () => {
      await api.setAutopilot(on);
      toast(on ? 'Autopilot on' : 'Autopilot off: nothing goes out unless you press Send', 'success');
      await render(root, params);
    });
  });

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
    const replied = event.target.closest('button[data-replied]');
    if (replied) {
      withBusy(replied, async () => {
        await api.markReplied(replied.dataset.replied);
        toast('Marked as replied: no more follow-ups to this company', 'success');
        await render(root, params);
      });
      return;
    }
    const anyway = event.target.closest('button[data-anyway]');
    if (anyway) {
      withBusy(anyway, async () => {
        await api.setEmailAnyway(anyway.dataset.anyway, true);
        toast('Its follow-ups go on', 'success');
        await render(root, params);
      });
      return;
    }
    const pause = event.target.closest('button[data-pause]');
    if (pause) {
      const paused = pause.dataset.pause === 'pause';
      withBusy(pause, async () => {
        await api.setSendingPaused(paused);
        toast(paused ? 'Sending paused: nothing goes out until you resume' : 'Sending resumed', 'success');
        await render(root, params);
      });
      return;
    }
    const settle = event.target.closest('button[data-settle]');
    if (settle) {
      withBusy(settle, async () => {
        try {
          await api.settleEmail(settle.dataset.email, settle.dataset.settle);
          toast(SETTLED[settle.dataset.settle], 'success');
        } finally {
          // Also when it was settled meanwhile: then the row goes away.
          await render(root, params);
        }
      });
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    withBusy(button, async () => {
      if (button.dataset.action === 'resume') {
        await api.resumeSending();
        toast('Sending resumed', 'success');
        await render(root, params);
        return;
      }
      const limit = Number(page.querySelector('input[name="limit"]').value) || undefined;
      if (button.dataset.action === 'send') await startJob({ type: 'send', limit });
      if (button.dataset.action === 'followups') await startJob({ type: 'send', followupsOnly: true, limit });
      if (button.dataset.action === 'inbox') await startJob({ type: 'inbox' });
    });
  });

  await load();
  // Coming from Overview or the menu: straight to the conversations, not the numbers above them.
  if (params.get('view') === 'replied') page.querySelector('#outreach-tabs').scrollIntoView();
}
