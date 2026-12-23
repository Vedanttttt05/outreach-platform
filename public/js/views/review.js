import { findContacts, writeLines } from '../actions.js';
import { api } from '../api.js';
import { closeDrawer, confidencePill, drawerClose, emptyState, fmt, html, icon, loading, openDrawer, pagerBar, scoreBadge, statusPill, toast, withBusy } from '../ui.js';
import { appliedControl, companyBadges, showCompany, toggleApplied } from './companies.js';

const DEFAULTS = { view: 'review', city: '', minScore: '', q: '', lineSource: '', kind: 'all', page: '1' };
const TABS = [
  { id: 'review', label: 'To review', count: 'toReview' },
  { id: 'ready', label: 'Approved', count: 'ready' },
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
};
/** What the company's mail server said about the mailbox. */
const MAILBOX_NOTES = {
  valid: ['mailbox exists', 'conf-high', 'Their mail server accepts this address and turns down a made-up one'],
  catch_all: ['can’t be confirmed', 'conf-low', 'Their mail server accepts any address, so this one can’t be confirmed. It gets no first email unless SEND_UNCONFIRMED=true (1 in 6 of these bounced)'],
  unknown: ['not confirmed', 'conf-low', 'Their mail server wouldn’t say whether this address exists. It gets no first email until it does, unless SEND_UNCONFIRMED=true (1 in 6 of these bounced)'],
};
const mailboxNote = (lead) => {
  const note = MAILBOX_NOTES[lead.mailboxCheck];
  return note ? html`<span>·</span><span class="pill ${note[1]}" title="${note[2]}">${note[0]}</span>` : '';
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
    ${templateError ? html`<div class="banner banner-error">${icon('alert')}<div><strong>templates/initial.md can't be used:</strong> ${templateError}</div></div>` : ''}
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
    tab.id === 'review' && contacts !== undefined ? `${fmt.number(toReview)} companies to email (${fmt.number(contacts)} contacts: one gets the email)` : '';
  return html`<div class="tabs">${TABS.map(
    (tab) => html`<button class="tab ${filters.view === tab.id ? 'active' : ''}" data-view="${tab.id}" title="${title(tab)}">
      ${tab.label} <span class="count">${fmt.number(status.counts[tab.count])}</span></button>`,
  )}</div>`;
}

function filterBar(cities, filters, minScore, status) {
  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;
  return html`
    <div class="toolbar">
      <input type="search" name="q" placeholder="Search company, domain or email" value="${filters.q}">
      <select name="city" title="City">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}</select>
      <input type="number" name="minScore" placeholder="Min score (${minScore})" value="${filters.minScore}" style="width:140px">
      <select name="kind" title="Kind of company">
        ${option('all', 'All companies', filters.kind)}${option('product', 'Product companies', filters.kind)}${option('hiring', 'Hiring now', filters.kind)}
      </select>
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
          <button class="btn btn-sm" data-action="approve-all">Approve all</button>
          ${status?.newCompaniesPerDay
            ? html`<span class="muted small bulk-note" title="Follow-ups count toward DAILY_LIMIT: each company gets up to 3 emails">Emails go out best first, about ${status.newCompaniesPerDay} new companies a day once follow-ups start. ${fmt.number(status.counts.ready)} approved so far.</span>`
            : ''}
        </div>`
      : ''}`;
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
          <div class="meta">${who ? html`<span>${who}</span><span>·</span>` : ''}${confidencePill(lead.confidence)}<span>via ${EMAIL_SOURCES[lead.emailSource] ?? lead.emailSource}</span>${mailboxNote(lead)}</div>
        </div>
      </header>
      <div class="draft" title="The start of the email; “Preview” shows all of it">
        <label class="greeting" title="Name used in the greeting; leave empty for “Hi there,”">Hi <input type="text" name="name" value="${lead.greeting === 'there' ? '' : lead.greeting}" placeholder="there">,</label>
        ${lead.context?.before ? html`<p class="draft-text">${lead.context.before}</p>` : ''}
        <textarea name="line" rows="1" aria-label="Opening line" placeholder="No opening line yet. Write one, or use “Write opening lines” above.">${lead.personalizedLine ?? ''}</textarea>
        ${lead.context?.after ? html`<p class="draft-text after">${lead.context.after}</p>` : ''}
      </div>
      ${keywords.length || lead.project || c.productName
        ? html`<div class="lead-facts">
            ${c.productName ? html`<span class="fact" title="Its own product, named by the AI check and backed up by its site">${icon('box')}Sells <strong>${c.productName}</strong></span>` : ''}
            ${lead.project
              ? html`<span class="fact" title="Picked from templates/projects.json by the tech and topics on their site">${icon('folder')}Mentions <strong>${lead.project.name}</strong>${lead.project.because.length ? ` (matches ${lead.project.because.join(', ')})` : ''}</span>`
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

function previewDrawer(preview) {
  return html`
    ${drawerClose()}
    <div class="drawer-head"><div class="grow">
      <h1>Email preview</h1>
      <div class="sub-line">Exactly what this contact would receive. Change the wording in <code>templates/initial.md</code>.</div>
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
          : html`<span class="warn-text">none: no resume file at RESUME_PATH</span>`}</dd>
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

  const refreshCounts = async () => {
    const fresh = await api.reviewStatus(filters.city || undefined);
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
        ? html`${data.items.map((lead) => leadCard(lead, filters.view, minScore))}`.toString()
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

  page.oninput = (event) => {
    if (event.target.matches('select[name="contact"]')) {
      withBusy(null, () => switchContact(event.target));
      return;
    }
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
    withBusy(target, async () => {
      if (action === 'applied') await toggleApplied(target);
      if (action === 'people') await findContacts({ city: cityName() });
      if (action === 'write') await writeLines({ city: cityName() });
      if (action === 'redo') await writeLines({ city: cityName(), redoFallback: true });
      if (action === 'approve-all') {
        const min = Number(page.querySelector('input[name="bulkMin"]').value);
        if (!Number.isInteger(min)) throw new Error('Enter a whole-number score');
        const { approved } = await api.approveAll(min, filters.city ? Number(filters.city) : undefined);
        toast(`Approved ${fmt.number(approved)} contacts at companies scoring ${min}+`, 'success');
        await Promise.all([load(), refreshCounts()]);
      }
      if (action === 'approve') {
        await saveEdits(card, { status: 'READY' });
        removeCard(card, 'Approved');
      }
      if (action === 'reject') {
        await saveEdits(card, { status: 'REJECTED' });
        removeCard(card, 'Rejected');
      }
      if (action === 'unapprove' || action === 'restore') {
        await saveEdits(card, { status: 'NEW' });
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

  await load();
}
