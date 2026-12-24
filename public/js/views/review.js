import { findContacts, startedJob, writeLines } from '../actions.js';
import { api } from '../api.js';
import { closeDrawer, confidencePill, drawerClose, emptyState, fmt, html, icon, loading, openDrawer, pagerBar, scoreBadge, statusPill, toast, withBusy } from '../ui.js';
import { appliedControl, companyBadges, hasShutDown, outsideOption, sayStillOpen, sayType, showCompany, toggleApplied } from './companies.js';

const DEFAULTS = { view: 'review', city: '', minScore: '', q: '', lineSource: '', kind: 'all', send: 'any', page: '1' };
const TABS = [
  { id: 'review', label: 'To review', count: 'toReview' },
  { id: 'ready', label: 'Approved', count: 'readyCompanies' },
  { id: 'rejected', label: 'Rejected', count: 'rejected' },
];
const LINE_SOURCES = {
  OLLAMA: ['Ollama', 'conf-high'],
  FALLBACK: ['rule-based', 'conf-low'],
  MANUAL: ['edited', 'conf-medium'],
  CSV: ['imported', ''],
};
const EMAIL_SOURCES = {
  SCRAPED_SITE: 'their website',
  LISTING: 'a business listing',
  GITHUB_PROFILE: 'GitHub',
  HUNTER: 'Hunter',
  PATTERN_GUESS: 'a guess',
  CSV: 'your import',
  NAME_PATTERN: 'their name on the site',
  MANUAL: 'you',
};
/** What the company's mail server said about the mailbox. */
const MAILBOX_NOTES = {
  valid: ['mailbox exists', 'conf-high', 'Their mail server accepts this address and turns down a made-up one.', ''],
  catch_all: ['can’t be confirmed', 'conf-low', 'Their mail server accepts any address, so this one can’t be confirmed.', 'It gets no first email unless SEND_UNCONFIRMED=true (1 in 6 of these bounced).'],
  unknown: ['not confirmed', 'conf-low', 'Their mail server wouldn’t say whether this address exists.', 'It gets no first email until it does, unless SEND_UNCONFIRMED=true (1 in 6 of these bounced).'],
};
/** Why a company gets no email for now, and what to do about it. */
const HOLDS = {
  in_touch: ['You’re already in touch with this company, so nobody else there is emailed.', false],
  gone: ['Their mail server says this mailbox doesn’t exist, so it won’t be emailed.', true],
  unconfirmed: ['Won’t be sent for now: their mail server doesn’t confirm this mailbox, and unconfirmed ones often bounce.', true],
  unchecked: ['This mailbox hasn’t been checked yet. The autopilot checks new contacts every day.', true],
};
/** Held for what the company is ("Who to email" on the Setup page), and the answers that let it go. */
const TYPE_HOLDS = {
  large: () => ['Too big to answer a cold email, so it never gets one. Apply on its site instead.', []],
  agency: () => ['It builds software for clients, and you email product companies only.', ['product', 'anyway']],
  unclear: (c) => [
    `Is this a product company? Its site ${c.signsRead ? 'doesn’t make that clear' : 'hasn’t been checked for that yet'}, so it waits for you.`,
    ['product', 'agency', 'anyway'],
  ],
  not_fit: () => ['It’s in another line of business and isn’t hiring, so it gets no email.', ['product', 'anyway']],
};
const TYPE_ANSWERS = {
  product: (c) => html`<button class="btn btn-sm" data-action="type" data-type="PRODUCT" data-company="${c.id}">Product company</button>`,
  agency: (c) => html`<button class="btn btn-sm" data-action="type" data-type="AGENCY" data-company="${c.id}">Agency</button>`,
  anyway: (c) => html`<button class="btn btn-sm btn-ghost" data-action="email-anyway" data-value="true" data-company="${c.id}" title="This company only: it gets its email once approved, whatever it is">Email anyway</button>`,
};
const typeHoldNote = ([text, answers], c) =>
  html`<div class="hold">${icon('building')}<span>${text}</span>${answers.length ? html`<span class="actions">${answers.map((answer) => TYPE_ANSWERS[answer](c))}</span>` : ''}</div>`;

/** Its own website says that it has shut down, in its words. */
const closedNote = (c) => html`<div class="hold">${icon('alert')}<span>It gets no email, because its website says it has shut down: “${c.closedNotice}”</span>
  <span class="actions"><button class="btn btn-sm" data-action="still-open" data-company="${c.id}" data-value="true" title="Its website is wrong, or the app misread it: it can be emailed again">It’s still open</button></span></div>`;

/** Another company in your list has addresses at the same domain, and only one of the two gets a first email. */
const sameDomainNote = ({ id, name, domain, inTouch }) => {
  const other = html`<a href="#" data-action="company" data-company="${id}">${name}</a>`;
  return html`<div class="hold">${icon('building')}<span>${inTouch
    ? html`You’re already in touch with ${other}, which has the same email domain (${domain}), so nobody here is emailed.`
    : html`${other} has the same email domain (${domain}) and gets the email first. Only one of the two is emailed.`}</span></div>`;
};

/** What you said about the company, with the way back. */
function yourAnswer(c) {
  const undo = (action, title) => html`<button class="btn btn-sm btn-ghost" data-action="${action}" data-company="${c.id}" data-type="" data-value="false" title="${title}">Undo</button>`;
  return html`${c.typeByYou && c.type !== 'LARGE' ? html`<span class="fact">${icon('check')}You said it’s ${c.typeByYou === 'PRODUCT' ? 'a product company' : 'an agency'}${undo('type', 'Its site decides again')}</span>` : ''}${c.emailAnyway ? html`<span class="fact">${icon('mail')}You chose to email it anyway${undo('email-anyway', 'It waits like the others of its kind')}</span>` : ''}${c.closedNotice && !hasShutDown(c) ? html`<span class="fact" title="Its website says: “${c.closedNotice}”">${icon('check')}You said it’s still open${undo('still-open', 'Nobody there is emailed again')}</span>` : ''}`;
}

const holdNote = (lead, c) => {
  if (lead.hold === 'closed' && c.id) return closedNote(c);
  if (lead.hold === 'same_domain' && lead.sameDomain) return sameDomainNote(lead.sameDomain);
  if (TYPE_HOLDS[lead.hold] && c.id) return typeHoldNote(TYPE_HOLDS[lead.hold](c), c);
  const hold = HOLDS[lead.hold];
  if (!hold || !c.id) return '';
  // A server that accepts any address can't confirm anyone else there either.
  const canSearch = hold[1] && lead.mailboxCheck !== 'catch_all';
  return html`<div class="hold">${icon('clock')}<span>${hold[0]}</span>
    ${hold[1] ? html`<span class="actions">${canSearch ? html`<button class="btn btn-sm" data-action="find-one" data-company="${c.id}" title="Asks their mail server again, and looks for the address of someone else they name. Nothing is sent.">${icon('search')}Look for someone else</button>` : ''}<button class="btn btn-sm" data-action="company" data-company="${c.id}" title="Their LinkedIn page, the people they name, and a note to copy">${icon('userPlus')}LinkedIn</button></span>` : ''}</div>`;
};
/** Addresses made up from a name or a pattern: only the mail server can vouch for them. */
const GUESSED = new Set(['PATTERN_GUESS', 'NAME_PATTERN']);
/** Why an unconfirmed address still gets its first email (outreach.chosen_by_you), or ''. */
const chosenBecause = (lead, company) => {
  if (lead.emailSource === 'MANUAL') return 'you typed it in';
  return company?.pickedAt && !GUESSED.has(lead.emailSource) ? 'you added this company yourself' : '';
};
/** Why the greeting doesn't use the name it has: the app isn't sure that it's a person's. */
const greetingHint = (lead) =>
  lead.name && lead.greeting === 'there'
    ? `“${lead.name}” may not be a person's first name, so the email says “Hi there,”. Type a name to use it.`
    : 'Name used in the greeting; leave empty for “Hi there,”';

const mailboxNote = (lead, company) => {
  const note = MAILBOX_NOTES[lead.mailboxCheck];
  if (!note) return '';
  const because = note[3] && chosenBecause(lead, company);
  const rule = because ? `It still gets its first email, since ${because}.` : note[3];
  return html`<span>·</span><span class="pill ${note[1]}" title="${`${note[2]} ${rule}`.trim()}">${note[0]}</span>`;
};

const EMPTY = {
  review: ['checkSquare', 'Nothing left to review', 'No emails match these filters. Change them, or score more companies.'],
  ready: ['send', 'Nothing approved yet', 'Approved emails wait here until you send them from the Outreach page.'],
  rejected: ['ban', 'Nothing rejected', 'Rejected contacts are kept here; “Restore” brings one back.'],
};

const wordCount = (text) => (text?.trim() ? text.trim().split(/\s+/).length : 0);

function readFilters(params) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, params.get(key) ?? value]));
}

function writeFilters(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value !== DEFAULTS[key]));
  history.replaceState(null, '', `#/review${params.size ? `?${params}` : ''}`);
}

function banners(status) {
  const { ollama, setupIssues, templateError, counts } = status;
  return html`
    ${templateError ? html`<div class="banner banner-error">${icon('alert')}<div><strong>An email template can't be used:</strong> ${templateError}</div></div>` : ''}
    ${ollama.problem
      ? html`<div class="banner banner-warn">${icon('alert')}<div>
          <strong>Opening lines will be rule-based</strong> ("I saw that X works on Y projects."), which is fine but generic.
          <div class="small">${ollama.problem}. Then use “Rewrite rule-based” here.</div>
        </div></div>`
      : html`<div class="banner banner-quiet">${icon('sparkles')}<div>Opening lines are written by <strong>${ollama.model}</strong>, running locally in Ollama.${counts.ruleBased > 0
          ? html` <span class="muted">${fmt.number(counts.ruleBased)} are rule-based (written while Ollama was busy or unreachable); “Rewrite” redoes them with the model.</span>`
          : ''}</div></div>`}
    ${counts.sharedOnly > 0
      ? html`<div class="banner banner-quiet">${icon('info')}<div>
          <strong>${fmt.number(counts.sharedOnly)} more companies</strong> only publish a shared inbox (info@, support@, sales@), so they aren't queued:
          nobody who hires reads those. “Find people” looks for the address of the founders and leads they name.
          <span class="muted">The rest are on the LinkedIn page.</span>
        </div></div>`
      : ''}
    ${setupIssues.length > 0
      ? html`<div class="banner banner-warn">${icon('alert')}<div><strong>Fix before sending</strong> (reviewing works without these):
          <ul>${setupIssues.map((issue) => html`<li>${issue}</li>`)}</ul></div></div>`
      : ''}`;
}

function header(status) {
  const { counts, ollama, dryRun } = status;
  const canRedo = !ollama.problem && counts.ruleBased > 0;
  return html`
    <div class="page-header">
      <div>
        <h1>Review</h1>
        <p>Check each email's opening line, fix the greeting if needed, and approve what you want sent. Nothing is sent from this page${dryRun ? ', and dry run is on' : ''}.</p>
      </div>
      <div class="actions">
        <button class="btn" data-action="add-company" title="A company you found yourself: its site is read, its founders' addresses looked for, and it shows up here">${icon('plus')}Add a company</button>
        <button class="btn" data-action="people" title="Checks queued contacts with their mail servers and finds the address of the people each company names. Nothing is sent.">${icon('search')}Find people</button>
        ${canRedo ? html`<button class="btn" data-action="redo" title="Runs in the background with ${ollama.model}">${icon('refresh')}Rewrite ${fmt.number(counts.ruleBased)} rule-based</button>` : ''}
        <button class="btn btn-primary" data-action="write" ${counts.withoutLine > 0 ? '' : 'disabled'}
          title="${counts.withoutLine > 0 ? 'Runs in the background; Ollama if available, otherwise rule-based' : 'Every queued lead has an opening line'}">
          ${icon('sparkles')}Write opening lines${counts.withoutLine > 0 ? ` (${fmt.number(counts.withoutLine)})` : ''}
        </button>
      </div>
    </div>`;
}

function tabs(status, filters) {
  const { contacts, toReview } = status.counts;
  const title = (tab) =>
    tab.id === 'review' && contacts !== undefined ? `${fmt.number(toReview)} companies (${fmt.number(contacts)} contacts: one per company gets the email)` : '';
  return html`<div class="tabs">${TABS.map(
    (tab) => html`<button class="tab ${filters.view === tab.id ? 'active' : ''}" data-view="${tab.id}" title="${title(tab)}">
      ${tab.label} <span class="count">${fmt.number(status.counts[tab.count])}</span></button>`,
  )}</div>`;
}

function filterBar(cities, filters, minScore, status) {
  const { types } = status;
  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;
  return html`
    <div class="toolbar">
      <input type="search" name="q" placeholder="Search company, domain or email" value="${filters.q}">
      <select name="city" title="City">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}${outsideOption(status, filters.city)}</select>
      <input type="number" name="minScore" placeholder="Min score (${minScore})" value="${filters.minScore}" style="width:140px">
      <select name="kind" title="Kind of company">
        ${option('all', 'All companies', filters.kind)}${status.products ? option('product', 'Product companies', filters.kind) : ''}${types ? html`${option('unclear', 'Unclear: you decide', filters.kind)}${option('agency', 'Agencies', filters.kind)}` : ''}${option('hiring', 'Hiring now', filters.kind)}${option('picked', 'Added by you', filters.kind)}
      </select>
      ${filters.view === 'rejected'
        ? ''
        : html`<select name="send" title="Whether the email goes out once approved">
            ${option('any', types ? 'Emailed or on hold' : 'Any mailbox', filters.send)}${option('now', 'Can be emailed now', filters.send)}${option('held', 'Can’t be emailed yet', filters.send)}
          </select>`}
      <select name="lineSource" title="Who wrote the opening line">
        ${option('', 'Any opening line', filters.lineSource)}${option('OLLAMA', 'Written by Ollama', filters.lineSource)}
        ${option('FALLBACK', 'Rule-based', filters.lineSource)}${option('MANUAL', 'Edited by you', filters.lineSource)}
        ${option('NONE', 'No line yet', filters.lineSource)}
      </select>
    </div>
    ${filters.view === 'review'
      ? html`<div class="bulk">
          ${icon('checkSquare')}
          <span title="A company’s best contact gets the email; its other contacts are used only if that one bounces">Approve every company scoring at least</span>
          <input type="number" name="bulkMin" value="${Math.max(minScore, 7)}">
          <label title="The others stay in Review: approving them sends nothing until their mailbox is confirmed"><input type="checkbox" name="bulkSendable" checked> that can be emailed now</label>
          <button class="btn btn-sm" data-action="approve-all">Approve all</button>
          ${status?.newCompaniesPerDay
            ? html`<span class="muted small bulk-note" title="Follow-ups count toward DAILY_LIMIT: each company gets up to 3 emails">Emails go out best first, about ${status.newCompaniesPerDay} new companies a day once follow-ups start. ${fmt.number(status.counts.sendable)} can be emailed now.</span>`
            : ''}
        </div>`
      : ''}`;
}

/** The cards, with a line where the companies that can't be emailed yet begin. */
function cards(items, view, minScore) {
  const firstHeld = items.findIndex((lead) => lead.hold);
  return items.map((lead, i) => html`${i === firstHeld && i > 0 ? html`<h2 class="list-divider">Can’t be emailed yet</h2>` : ''}${leadCard(lead, view, minScore)}`);
}

function leadCard(lead, view, minScore) {
  const c = lead.company ?? {};
  const [sourceLabel, sourceClass] = LINE_SOURCES[lead.lineSource] ?? ['no line yet', 'status-rejected'];
  const place = [c.locality && c.locality !== c.city ? c.locality : null, c.city].filter(Boolean).join(', ');
  const keywords = (c.matchedKeywords ?? []).filter((k) => k !== 'Internships');
  const who = [lead.name, lead.role].filter(Boolean).join(', ');
  return html`
    <article class="lead-card" data-id="${lead.id}">
      <header>
        ${scoreBadge(c.score ?? null, minScore)}
        <div class="grow">
          <div class="name-line"><a href="#" class="company-name" data-action="company" data-company="${c.id}">${c.name ?? '(no company)'}</a>${companyBadges({ ...c, hasLinkedin: false })}${view !== 'review' ? statusPill(lead.status) : ''}</div>
          <div class="sub-line">${place || '—'}${c.website ? html` · <a href="${c.website}" target="_blank" rel="noopener">${c.domain ?? 'website'} ↗</a>` : ''}</div>
        </div>
        <div class="lead-to">
          ${lead.alternates?.length
            ? html`<select class="contact-select" name="contact" title="Who gets the email: one contact per company">
                ${[lead, ...lead.alternates].map((l) => html`<option value="${l.id}" ${l.id === lead.id ? 'selected' : ''}>${l.email} (${String(l.confidence).toLowerCase()})</option>`)}
              </select>`
            : html`<div class="to">${icon('mail')}<strong>${lead.email}</strong></div>`}
          <div class="meta">${who ? html`<span>${who}</span><span>·</span>` : ''}${confidencePill(lead.confidence)}<span>via ${EMAIL_SOURCES[lead.emailSource] ?? lead.emailSource}</span>${mailboxNote(lead, c)}</div>
        </div>
      </header>
      <div class="draft" title="The start of the email; “Preview” shows all of it">
        <label class="greeting" title="${greetingHint(lead)}">Hi <input type="text" name="name" value="${lead.greeting === 'there' ? '' : lead.greeting}" placeholder="there">,</label>
        ${lead.context?.before ? html`<p class="draft-text">${lead.context.before}</p>` : ''}
        <textarea name="line" rows="1" aria-label="Opening line" placeholder="No opening line yet. Write one, or use “Write opening lines” above.">${lead.personalizedLine ?? ''}</textarea>
        ${lead.context?.after ? html`<p class="draft-text after">${lead.context.after}</p>` : ''}
      </div>
      ${view === 'rejected' ? '' : holdNote(lead, c)}
      ${c.id || keywords.length || lead.project || c.productName
        ? html`<div class="lead-facts">
            ${c.id ? pitchControl(c) : ''}
            ${yourAnswer(c)}
            ${c.openings?.length ? html`<span class="fact" title="${c.openings.map((o) => o.title).join(', ')}">${icon('target')}Hiring <strong>${c.openings[0].title}</strong>${c.openings.length > 1 ? ` and ${c.openings.length - 1} more` : ''}</span>` : ''}
            ${c.productName ? html`<span class="fact" title="Its own product, named by the AI check and backed up by its site">${icon('box')}Sells <strong>${c.productName}</strong></span>` : ''}
            ${lead.project
              ? html`<span class="fact" title="Picked from your work samples (Setup page) by the tools and topics on their site">${icon('folder')}Mentions <strong>${lead.project.name}</strong>${lead.project.because.length ? ` (matches ${lead.project.because.join(', ')})` : ''}</span>`
              : ''}
            ${keywords.length ? html`<span class="fact">${icon('cpu')}<span class="chips">${keywords.slice(0, 6).map((k) => html`<span class="chip">${k}</span>`)}${keywords.length > 6 ? html`<span class="chip chip-more">+${keywords.length - 6}</span>` : ''}</span></span>` : ''}
          </div>`
        : ''}
      <footer>
        <div class="actions">
          ${view === 'review' ? html`<button class="btn btn-primary btn-sm" data-action="approve" ${lead.personalizedLine ? '' : 'disabled'} title="Needs an opening line">${icon('check')}Approve</button>` : ''}
          ${view === 'ready' ? html`<button class="btn btn-sm" data-action="unapprove">${icon('reply')}Back to review</button>` : ''}
          ${view === 'rejected' ? html`<button class="btn btn-sm" data-action="restore">${icon('reply')}Restore</button>` : ''}
          <button class="btn btn-sm" data-action="preview">${icon('eye')}Preview</button>
          ${c.jobsUrl ? html`<a class="btn btn-sm" href="${c.jobsUrl}" target="_blank" rel="noopener" title="Apply on their jobs or careers page too">${icon('briefcase')}Apply</a>` : ''}
          ${c.jobsUrl && c.id ? appliedControl(c) : ''}
          ${view !== 'rejected' ? html`<button class="btn btn-sm btn-ghost btn-danger" data-action="reject">${icon('x')}Reject</button>` : ''}
        </div>
        <div class="line-meta">
          <span class="pill ${sourceClass}" data-source title="Who wrote the opening line">${sourceLabel}</span>
          <span class="muted small" data-words>${wordCount(lead.personalizedLine)} words</span>
        </div>
      </footer>
    </article>`;
}

/** What the company's first email asks for, and the role for a job; changing it rewrites the email around the line. */
function pitchControl(c) {
  const job = c.pitch === 'job';
  return html`<span class="fact pitch" title="What the first email asks for. A job email names the role, and says when you graduate if you filled that in.">${icon('briefcase')}Asks for
    <select name="pitch" data-company="${c.id}" aria-label="What the email asks for">
      <option value="internship" ${job ? '' : 'selected'}>an internship</option>
      <option value="job" ${job ? 'selected' : ''}>a full-time job</option>
    </select>
    ${job ? html`<input type="text" name="role" data-company="${c.id}" value="${c.openRole ?? ''}" placeholder="Role, as they name it" maxlength="120" aria-label="The role they're hiring for">` : ''}</span>`;
}

function addDrawer() {
  return html`
    ${drawerClose()}
    <div class="drawer-head"><div class="grow">
      <h1>Add a company</h1>
      <div class="sub-line">A company you found yourself. Its site is read, the founders' addresses are looked for, and it shows up in Review for you to approve. It's queued whatever its score: you picked it.</div>
    </div></div>
    <form class="pick-form" id="pick-form" autocomplete="off" novalidate>
      <label class="field"><span class="field-label">Website</span>
        <input type="text" name="website" placeholder="acme.io" spellcheck="false">
      </label>
      <label class="field"><span class="field-label">Job post <em>optional</em></span>
        <input type="text" name="jobUrl" placeholder="A Wellfound, Lever, Greenhouse, Ashby or YC link" spellcheck="false">
        <small>The role is read from it, and it becomes the company's Apply link. A job link alone is enough when the company's site can be found from it.</small>
      </label>
      <label class="field"><span class="field-label">Email <em>optional</em></span>
        <input type="text" name="email" placeholder="founder@acme.io" spellcheck="false">
        <small>Someone there you want to write to. Leave it empty and their site is searched for the founders.</small>
      </label>
      <fieldset class="field"><legend class="field-label">Ask for</legend>
        <div class="choice">
          <label><input type="radio" name="pitch" value="job" checked> A full-time job</label>
          <label><input type="radio" name="pitch" value="internship"> An internship</label>
        </div>
      </fieldset>
      <label class="field" data-role-field><span class="field-label">Role <em>optional</em></span>
        <input type="text" name="role" placeholder="As their job post names it" maxlength="120">
        <small>Left empty, the email asks to join as the job title on your Setup page.</small>
      </label>
      <div class="pick-found" id="pick-found" hidden></div>
      <div class="actions"><button class="btn btn-primary" type="submit">${icon('plus')}Add</button></div>
    </form>
    <div class="pick-added" id="pick-added"></div>`;
}

/** What the lookup found, under the form: the company, and anything to check. */
function foundNote(found) {
  const existing = found.existing
    ? html`<div class="small muted">${found.existing.picked ? 'Already added' : 'Already in your list'} as <strong>${found.existing.name}</strong>; adding it again makes it yours with these choices.</div>`
    : '';
  return html`<div class="pick-found-head">${icon('globe')}<strong>${found.name ?? found.domain}</strong><a href="${found.website}" target="_blank" rel="noopener" class="muted small">${found.domain} ↗</a></div>
    ${existing}
    ${found.notes.length ? html`<ul class="small">${found.notes.map((note) => html`<li>${note}</li>`)}</ul>` : ''}`;
}

/** The add-company drawer's behaviour: look up what was pasted, then add, and stay open for the next one. */
function wireAddDrawer() {
  const drawer = document.getElementById('drawer');
  const form = drawer.querySelector('#pick-form');
  const found = drawer.querySelector('#pick-found');
  const added = drawer.querySelector('#pick-added');
  const roleInput = form.elements.role;
  let roleEdited = false;
  let lookupId = 0;
  const value = (name) => form.elements[name].value.trim();

  const lookUp = async () => {
    const body = { website: value('website'), jobUrl: value('jobUrl'), email: value('email') };
    if (!body.website && !body.jobUrl && !body.email) {
      found.hidden = true;
      return;
    }
    const current = ++lookupId;
    found.hidden = false;
    found.innerHTML = loading('Looking it up…').toString();
    try {
      const result = await api.lookupPick(body);
      if (current !== lookupId) return;
      found.innerHTML = foundNote(result).toString();
      if (result.role && !roleEdited) roleInput.value = result.role;
    } catch (error) {
      if (current !== lookupId) return;
      found.innerHTML = html`<div class="warn-text small">${error.message}</div>`.toString();
    }
  };

  form.addEventListener('change', (event) => {
    if (event.target.name === 'pitch') {
      form.querySelector('[data-role-field]').hidden = form.elements.pitch.value !== 'job';
      return;
    }
    if (['website', 'jobUrl', 'email'].includes(event.target.name)) lookUp();
  });
  roleInput.addEventListener('input', () => {
    roleEdited = true;
  });

  form.onsubmit = (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    withBusy(button, async () => {
      const pitch = form.elements.pitch.value;
      const result = await api.addPick({
        website: value('website'),
        jobUrl: value('jobUrl'),
        email: value('email'),
        role: pitch === 'job' ? value('role') : '',
        pitch,
      });
      startedJob(result.job);
      added.insertAdjacentHTML(
        'afterbegin',
        html`<div class="pick-added-item">${icon('check')}<div><strong>${result.name}</strong> ${result.created ? 'added' : 'is yours now'}: reading its site and looking for the founders. It shows up in Review in a minute${result.email ? html`, with <strong>${result.email}</strong>` : ''}.
          ${result.notes.length ? html`<ul class="small">${result.notes.map((note) => html`<li>${note}</li>`)}</ul>` : ''}</div></div>`.toString(),
      );
      for (const name of ['website', 'jobUrl', 'email', 'role']) form.elements[name].value = '';
      roleEdited = false;
      found.hidden = true;
      form.elements.website.focus();
    });
  };
  form.elements.website.focus();
}

function previewDrawer(preview) {
  return html`
    ${drawerClose()}
    <div class="drawer-head"><div class="grow">
      <h1>Email preview</h1>
      <div class="sub-line">Exactly what this contact would receive. Change the wording on the <a href="#/setup">Setup page</a>.</div>
    </div></div>
    ${preview.setupIssues.length
      ? html`<div class="banner banner-warn" style="margin-top:16px">${icon('alert')}<div><strong>Fix before sending:</strong><ul>${preview.setupIssues.map((i) => html`<li>${i}</li>`)}</ul></div></div>`
      : ''}
    <div class="mail">
      <dl class="mail-head">
        <dt>To</dt><dd>${preview.to}</dd>
        <dt>Subject</dt><dd><strong>${preview.subject}</strong></dd>
        <dt>Attached</dt><dd>${preview.attachment
          ? html`<span class="attachment">${icon('paperclip')}${preview.attachment}</span>`
          : html`<span class="warn-text">none: add your resume on the Setup page</span>`}</dd>
      </dl>
      <div class="mail-body">${preview.text}</div>
    </div>
    <div class="actions" style="margin-top:14px">
      <button class="btn btn-sm" data-action="test-send" data-id="${preview.leadId}" title="Sends this exact email (with the resume) to your own GMAIL_USER, so you can see it in Gmail. Nothing changes for this lead.">${icon('send')}Send me a test</button>
      <span class="muted small">Sent as plain text with a simple HTML version.</span>
    </div>`;
}

function errorDrawer(message) {
  return html`
    ${drawerClose()}
    <div class="drawer-head"><div class="grow"><h1>Can't build this email</h1></div></div>
    <div class="banner banner-error" style="margin-top:16px">${icon('alert')}<div>${message}</div></div>`;
}

export async function render(root, params) {
  const filters = readFilters(params);
  const [status, cities] = await Promise.all([api.reviewStatus(), api.cities()]);
  const minScore = status.minScore;

  root.innerHTML = html`
    <div class="review-page">
      <div id="review-header">${header(status)}</div>
      ${banners(status)}
      <div id="review-tabs">${tabs(status, filters)}</div>
      <div class="banner banner-warn" id="review-held" hidden></div>
      <div id="review-filters">${filterBar(cities, filters, minScore, status)}</div>
      <div class="lead-list" id="lead-list"><div class="card">${loading()}</div></div>
      <div class="pager card" id="lead-pager"></div>
    </div>`.toString();
  // Handlers live on this page's element, so they disappear with it when you navigate away.
  const page = root.querySelector('.review-page');

  const list = page.querySelector('#lead-list');
  const pagerEl = page.querySelector('#lead-pager');
  let requestId = 0;
  /** The leads on this page and their companies' other contacts, to switch between. */
  let leadsById = new Map();

  const showHeld = (counts) => {
    const el = page.querySelector('#review-held');
    el.hidden = filters.view !== 'ready' || !counts.held;
    el.innerHTML = html`${icon('clock')}<div><strong>${fmt.number(counts.held)} of ${fmt.number(counts.readyCompanies)} approved companies get no email for now.</strong>
      Each says why, and what you can do. The <a href="#/linkedin">LinkedIn page</a> has a few to write to each day.</div>`.toString();
  };

  const refreshCounts = async () => {
    const fresh = await api.reviewStatus(filters.city || undefined);
    status.counts = fresh.counts;
    showHeld(fresh.counts);
    page.querySelector('#review-tabs').innerHTML = tabs(fresh, filters).toString();
    page.querySelector('#review-header').innerHTML = header(fresh).toString();
  };

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    try {
      const data = await api.leads(filters);
      if (current !== requestId) return;
      leadsById = new Map(data.items.flatMap((lead) => [lead, ...(lead.alternates ?? [])]).map((lead) => [lead.id, lead]));
      list.innerHTML = data.items.length
        ? html`${cards(data.items, filters.view, minScore)}`.toString()
        : html`<div class="card">${emptyState(...EMPTY[filters.view])}</div>`.toString();
      pagerEl.innerHTML = pagerBar(data, data.perCompany ? ['company', 'companies'] : ['email', 'emails']).toString();
      pagerEl.hidden = data.total <= data.pageSize;
    } catch (error) {
      list.innerHTML = html`<div class="card">${emptyState('alert', "Couldn't load emails", error.message)}</div>`.toString();
    }
  };

  const cityName = () => cities.find((c) => String(c.id) === filters.city)?.name;

  /** Saves the card's edited line/name, if any. Returns false when saving failed. */
  const saveEdits = async (card, extra = {}) => {
    const line = card.querySelector('textarea[name="line"]');
    const name = card.querySelector('input[name="name"]');
    const patch = { ...extra };
    if (line.value !== line.defaultValue) patch.personalizedLine = line.value;
    if (name.value !== name.defaultValue) patch.name = name.value;
    if (Object.keys(patch).length === 0) return true;
    const updated = await api.updateLead(card.dataset.id, patch);
    line.defaultValue = updated.personalizedLine ?? '';
    line.value = line.defaultValue;
    name.defaultValue = updated.greeting === 'there' ? '' : updated.greeting;
    name.value = name.defaultValue;
    if ('personalizedLine' in patch) {
      const [label, cls] = LINE_SOURCES[updated.lineSource] ?? ['no line yet', 'status-rejected'];
      const pill = card.querySelector('[data-source]');
      pill.textContent = label;
      pill.className = `pill ${cls}`;
    }
    return updated;
  };

  /** An approved card stands for its company: the other approved contacts there go the same way. */
  const others = async (card, status) => {
    if (filters.view !== 'ready') return;
    for (const { id } of leadsById.get(Number(card.dataset.id))?.alternates ?? []) await api.updateLead(id, { status });
  };

  const removeCard = (card, message) => {
    card.classList.add('removing');
    setTimeout(() => card.remove(), 250);
    if (message) toast(message, 'success');
    refreshCounts().catch(() => {});
  };

  const switchContact = async (select) => {
    const card = select.closest('.lead-card');
    const current = leadsById.get(Number(card.dataset.id));
    const chosen = leadsById.get(Number(select.value));
    if (!current || !chosen || current === chosen) return;
    await saveEdits(card);
    const line = card.querySelector('textarea[name="line"]').value.trim();
    current.personalizedLine = line || null;
    if (line && line !== (chosen.personalizedLine ?? '')) {
      const updated = await api.updateLead(chosen.id, { personalizedLine: line });
      chosen.personalizedLine = updated.personalizedLine;
      chosen.lineSource = updated.lineSource;
    }
    chosen.alternates = [current, ...(current.alternates ?? [])].filter((lead) => lead.id !== chosen.id);
    current.alternates = undefined;
    card.outerHTML = leadCard(chosen, filters.view, minScore).toString();
  };

  /** Saves what a company's email asks for, then redraws the list: the email around each line changes. */
  const savePitch = async (element) => {
    const card = element.closest('.lead-card');
    const select = card.querySelector('select[name="pitch"]');
    const role = card.querySelector('input[name="role"]');
    await saveEdits(card);
    await api.setPitch(element.dataset.company, select.value, role?.value ?? null);
    toast(select.value === 'job' ? 'This email now asks for a full-time job' : 'This email now asks for an internship', 'success');
    await load();
  };

  page.oninput = (event) => {
    if (event.target.matches('select[name="contact"]')) {
      withBusy(null, () => switchContact(event.target));
      return;
    }
    if (event.target.matches('select[name="pitch"]')) {
      withBusy(null, () => savePitch(event.target));
      return;
    }
    if (event.target.matches('input[name="role"]')) return;
    const { name, value, type, checked } = event.target;
    if (event.target.matches('textarea[name="line"]')) {
      const card = event.target.closest('.lead-card');
      card.querySelector('[data-words]').textContent = `${wordCount(value)} words`;
      const approve = card.querySelector('[data-action="approve"]');
      if (approve) approve.disabled = !value.trim();
      return;
    }
    if (!(name in DEFAULTS) || name === 'view' || name === 'page') return;
    filters[name] = type === 'checkbox' ? (checked ? 'true' : '') : value;
    filters.page = '1';
    clearTimeout(page.debounce);
    page.debounce = setTimeout(() => {
      load();
      if (name === 'city') refreshCounts().catch(() => {});
    }, type === 'search' || type === 'number' ? 300 : 0);
  };

  // Edits are saved when the field loses focus.
  page.addEventListener('focusout', (event) => {
    const card = event.target.closest('.lead-card');
    if (card && event.target.matches('input[name="role"]') && event.target.value !== event.target.defaultValue) {
      withBusy(null, () => savePitch(event.target));
      return;
    }
    if (!card || !event.target.matches('textarea[name="line"], input[name="name"]')) return;
    saveEdits(card).catch((error) => toast(error.message, 'error'));
  });

  page.onclick = (event) => {
    const tab = event.target.closest('button[data-view]');
    if (tab) {
      filters.view = tab.dataset.view;
      filters.page = '1';
      page.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      page.querySelector('#review-filters').innerHTML = filterBar(cities, filters, minScore, status).toString();
      showHeld(status.counts);
      load();
      return;
    }
    const pageButton = event.target.closest('button[data-page]');
    if (pageButton) {
      filters.page = pageButton.dataset.page;
      load();
      window.scrollTo({ top: 0 });
      return;
    }
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action } = target.dataset;
    const card = target.closest('.lead-card');

    if (action === 'company') {
      event.preventDefault();
      withBusy(null, () => showCompany(target.dataset.company));
      return;
    }
    if (action === 'add-company') {
      openDrawer(addDrawer());
      wireAddDrawer();
      document.getElementById('drawer').onclick = (e) => {
        if (e.target.closest('[data-action="close"]')) closeDrawer();
      };
      return;
    }
    withBusy(target, async () => {
      if (action === 'applied') await toggleApplied(target);
      if (action === 'type' || action === 'email-anyway' || action === 'still-open') {
        await saveEdits(card);
        if (action === 'type') await sayType(target.dataset.company, target.dataset.type || null);
        else if (action === 'still-open') await sayStillOpen(target.dataset.company, target.dataset.value === 'true');
        else {
          const anyway = target.dataset.value === 'true';
          await api.setEmailAnyway(target.dataset.company, anyway);
          toast(anyway ? 'It gets its email once approved' : 'It waits again', 'success');
        }
        await Promise.all([load(), refreshCounts()]);
      }
      if (action === 'find-one') await findContacts({ companyId: Number(target.dataset.company) });
      if (action === 'people') await findContacts({ city: cityName() });
      if (action === 'write') await writeLines({ city: cityName() });
      if (action === 'redo') await writeLines({ city: cityName(), redoFallback: true });
      if (action === 'approve-all') {
        const min = Number(page.querySelector('input[name="bulkMin"]').value);
        if (!Number.isInteger(min)) throw new Error('Enter a whole-number score');
        const { approved } = await api.approveAll(min, filters.city === 'outside' ? 'outside' : filters.city ? Number(filters.city) : undefined, page.querySelector('input[name="bulkSendable"]').checked);
        toast(`Approved ${fmt.number(approved)} contacts at companies scoring ${min}+`, 'success');
        await Promise.all([load(), refreshCounts()]);
      }
      if (action === 'approve') {
        await saveEdits(card, { status: 'READY' });
        removeCard(card, 'Approved');
      }
      if (action === 'reject') {
        await saveEdits(card, { status: 'REJECTED' });
        await others(card, 'REJECTED');
        removeCard(card, 'Rejected');
      }
      if (action === 'unapprove' || action === 'restore') {
        await saveEdits(card, { status: 'NEW' });
        await others(card, 'NEW');
        removeCard(card, 'Moved back to review');
      }
      if (action === 'preview') {
        await saveEdits(card);
        try {
          openDrawer(previewDrawer(await api.previewLead(card.dataset.id)));
        } catch (error) {
          openDrawer(errorDrawer(error.message));
        }
        document.getElementById('drawer').onclick = (e) => {
          if (e.target.closest('[data-action="close"]')) closeDrawer();
          const test = e.target.closest('[data-action="test-send"]');
          if (test) {
            withBusy(test, async () => {
              const { to } = await api.testSend(test.dataset.id);
              toast(`Test email sent to ${to}. Check your inbox.`, 'success');
            });
          }
        };
      }
    });
  };

  showHeld(status.counts);
  await load();
}
