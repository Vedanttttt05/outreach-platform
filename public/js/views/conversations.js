import { api } from '../api.js';
import { emptyState, fmt, html, icon, scoreBadge, toast } from '../ui.js';

// Companies that answered: whose turn it is, where it stands, and what comes next (Outreach > Replied).

const STAGES = [
  ['replied', 'Replied'],
  ['call', 'Call'],
  ['task', 'Test task'],
  ['interview', 'Interview'],
  ['offer', 'Offer'],
  ['closed', 'Closed'],
];
/** What the date is for, by stage. */
const DATE_LABEL = { replied: 'Reminder', call: 'Call on', task: 'Due by', interview: 'Interview on', offer: 'Answer by', closed: 'Reminder' };
const CHANNEL = { linkedin: 'on LinkedIn', other: 'outside email' };

const pad = (n) => String(n).padStart(2, '0');
/** A time as a datetime-local input wants it, in this computer's time zone. */
const inputTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Finds the thread in Gmail: the message itself when it's known, else everything from that address. */
function gmailLink(c, account) {
  const message = c.messages[0];
  const query = message?.messageId?.startsWith('<') && !message.messageId.startsWith('<no-id') ? `rfc822msgid:${message.messageId.slice(1, -1)}` : c.contact ? `from:${message?.fromEmail ?? c.contact.email}` : null;
  return query && `https://mail.google.com/mail/${account ? `?authuser=${encodeURIComponent(account)}` : ''}#search/${encodeURIComponent(query)}`;
}

function turn(c) {
  if (c.stage === 'closed') return '';
  if (c.overdue) return html`<span class="pill status-bounced">waiting for you · ${fmt.ago(c.repliedAt)}</span>`;
  if (c.yourTurn) return html`<span class="pill conf-medium">your turn · ${fmt.ago(c.repliedAt)}</span>`;
  return html`<span class="pill conf-high">you answered ${fmt.ago(c.answeredAt)}</span>`;
}

function card(c, minScore, account) {
  const gmail = c.channel === 'email' || c.messages.length ? gmailLink(c, account) : null;
  const { company } = c;
  return html`
    <article class="lead-card conversation" data-conversation="${company.id}">
      <header>
        ${scoreBadge(company.score, minScore)}
        <div class="grow">
          <a href="#" class="company-name" data-company="${company.id}">${company.name}</a>
          <div class="sub-line">${[c.contact?.name, c.contact?.email, company.city].filter(Boolean).join(' · ')}</div>
        </div>
        <div class="conversation-turn">${c.nextIsDue ? html`<span class="pill status-bounced">${new Date(c.nextAt) < new Date() ? 'date passed' : 'today'}</span>` : ''}${turn(c)}</div>
      </header>
      ${c.messages.length
        ? html`<ul class="messages">${c.messages.map((m) => html`<li><span class="muted small">${fmt.ago(m.receivedAt)}</span> ${m.snippet ?? ''}</li>`)}</ul>`
        : html`<p class="muted small conversation-note">${CHANNEL[c.channel] ? `They answered ${CHANNEL[c.channel]}.` : 'Their reply isn’t copied here: open it in Gmail.'}</p>`}
      <div class="conversation-fields">
        <label><span class="field-label">Stage</span><select name="stage">${STAGES.map(([key, label]) => html`<option value="${key}" ${key === c.stage ? 'selected' : ''}>${label}</option>`)}</select></label>
        <label><span class="field-label">${DATE_LABEL[c.stage]}</span><input type="datetime-local" name="nextAt" value="${inputTime(c.nextAt)}"></label>
        <label class="grow"><span class="field-label">Notes</span><textarea name="notes" rows="1" maxlength="4000" placeholder="What they asked for, what you promised">${c.notes ?? ''}</textarea></label>
      </div>
      <footer><div class="actions">
        ${gmail ? html`<a class="btn btn-sm ${c.yourTurn ? 'btn-primary' : ''}" href="${gmail}" target="_blank" rel="noopener noreferrer">${icon('mail')}Open in Gmail</a>` : ''}
        ${c.stage === 'closed' ? '' : c.yourTurn
          ? html`<button class="btn btn-sm" data-answered="true" title="Answers sent from Gmail are noticed at the next inbox check; use this for a call or LinkedIn">${icon('check')}I answered</button>`
          : html`<button class="btn btn-sm btn-ghost" data-answered="false">Still my turn</button>`}
      </div></footer>
    </article>`;
}

/** Draws the conversations into `el` and keeps what you change. `account` is the Gmail address emails go out from. */
export async function showConversations(el, account) {
  const load = async () => {
    const { items, optedOut, minScore } = await api.conversations();
    if (!el.isConnected || el.dataset.view !== 'replied') return;
    el.innerHTML = html`
      ${items.length
        ? items.map((c) => card(c, minScore, account))
        : html`<div class="card">${emptyState('reply', 'No replies yet', 'Replies show up here after an inbox check; the follow-ups to them stop on their own.')}</div>`}
      ${optedOut.length ? html`<p class="muted small">Asked not to be emailed: ${optedOut.map((lead) => lead.company?.name ?? lead.email).join(', ')}.</p>` : ''}`.toString();
  };

  const save = async (id, patch, message) => {
    try {
      await api.updateConversation(id, patch);
      if (message) toast(message, 'success');
      window.dispatchEvent(new CustomEvent('leads:changed'));
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  el.onchange = async (event) => {
    const { name, value } = event.target;
    const id = event.target.closest('[data-conversation]')?.dataset.conversation;
    if (!id) return;
    if (name === 'notes') await save(id, { notes: value }, 'Note saved');
    if (name === 'nextAt') await save(id, { nextAt: value ? new Date(value).toISOString() : null }, value ? 'Date saved' : 'Date removed');
    if (name === 'stage') await save(id, { stage: value }, 'Saved');
    // The order and labels follow the stage and date; a note changes neither, and you may still be typing.
    if (name === 'stage') await load();
  };
  el.onclick = async (event) => {
    const button = event.target.closest('button[data-answered]');
    if (!button) return;
    button.disabled = true;
    await save(button.closest('[data-conversation]').dataset.conversation, { answered: button.dataset.answered === 'true' });
    await load();
  };
  await load();
}
