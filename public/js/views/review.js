import { writeLines } from '../actions.js';
import { api } from '../api.js';
import { closeDrawer, confidencePill, fmt, html, openDrawer, scoreBadge, statusPill, toast, withBusy } from '../ui.js';
import { companyBadges, showCompany } from './companies.js';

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
  const { ollama, setupIssues, templateError } = status;
  return html`
    ${templateError ? html`<div class="banner banner-error"><div><strong>templates/initial.md can't be used:</strong> ${templateError}</div></div>` : ''}
    ${ollama.problem
      ? html`<div class="banner banner-warn"><div>
          <strong>Opening lines will be rule-based</strong> ("I saw that X works on Y projects."), which is fine but generic.
          <div class="small">${ollama.problem}. Then use “Rewrite rule-based lines” here.</div>
        </div></div>`
      : html`<div class="banner"><div>Opening lines are written by <strong>${ollama.model}</strong>, running locally in Ollama.</div></div>`}
    ${setupIssues.length > 0
      ? html`<div class="banner banner-warn"><div><strong>Fix before sending</strong> (reviewing works without these):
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
        <p class="muted">Check each email's opening line, fix the greeting if needed, and approve what you want sent. Nothing is sent from this page${dryRun ? ', and DRY_RUN is on' : ''}.</p>
      </div>
      <div class="actions">
        ${canRedo ? html`<button class="btn" data-action="redo">Rewrite ${fmt.number(counts.ruleBased)} rule-based lines</button>` : ''}
        <button class="btn btn-primary" data-action="write" ${counts.withoutLine > 0 ? '' : 'disabled'}
          title="${counts.withoutLine > 0 ? 'Runs in the background; Ollama if available, otherwise rule-based' : 'Every queued lead has an opening line'}">
          Write opening lines${counts.withoutLine > 0 ? ` (${fmt.number(counts.withoutLine)})` : ''}
        </button>
      </div>
    </div>`;
}

function tabs(status, filters) {
  return html`<div class="tabs">${TABS.map(
    (tab) => html`<button class="tab ${filters.view === tab.id ? 'active' : ''}" data-view="${tab.id}">
      ${tab.label} <span class="count">${fmt.number(status.counts[tab.count])}</span></button>`,
  )}</div>`;
}

function filterBar(cities, filters, minScore) {
  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;
  return html`
    <div class="filters">
      <input type="search" name="q" placeholder="Search company, domain or email" value="${filters.q}">
      <select name="city">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}</select>
      <input type="number" name="minScore" placeholder="Min score (${minScore})" value="${filters.minScore}" style="width:150px">
      <select name="kind">
        ${option('all', 'All companies', filters.kind)}${option('product', 'Product companies', filters.kind)}${option('hiring', 'Hiring now', filters.kind)}
      </select>
      <select name="lineSource">
        ${option('', 'Any opening line', filters.lineSource)}${option('OLLAMA', 'Written by Ollama', filters.lineSource)}
        ${option('FALLBACK', 'Rule-based', filters.lineSource)}${option('MANUAL', 'Edited by you', filters.lineSource)}
        ${option('NONE', 'No line yet', filters.lineSource)}
      </select>
    </div>
    ${filters.view === 'review'
      ? html`<div class="bulk">
          <span>Approve every lead with an opening line whose company scores at least</span>
          <input type="number" name="bulkMin" value="${Math.max(minScore, 7)}" style="width:80px">
          <button class="btn btn-sm" data-action="approve-all">Approve all</button>
        </div>`
      : ''}`;
}

function leadCard(lead, view, minScore) {
  const c = lead.company ?? {};
  const [sourceLabel, sourceClass] = LINE_SOURCES[lead.lineSource] ?? ['no line yet', 'status-rejected'];
  const place = [c.locality && c.locality !== c.city ? c.locality : null, c.city].filter(Boolean).join(', ');
  const keywords = (c.matchedKeywords ?? []).filter((k) => k !== 'Internships');
  return html`
    <article class="lead-card" data-id="${lead.id}">
      <header>
        ${scoreBadge(c.score ?? null, minScore)}
        <div class="grow">
          <a href="#" class="company-name" data-action="company" data-company="${c.id}">${c.name ?? '(no company)'}</a>${companyBadges({ ...c, hasLinkedin: false })}
          <div class="muted small">${place || '—'}${c.website ? html` · <a href="${c.website}" target="_blank" rel="noopener">${c.domain ?? 'website'} ↗</a>` : ''}</div>
        </div>
        ${view !== 'review' ? statusPill(lead.status) : ''}
      </header>
      ${keywords.length ? html`<div class="chips">${keywords.slice(0, 8).map((k) => html`<span class="chip">${k}</span>`)}</div>` : ''}
      <div class="lead-to">
        <span>To <strong>${lead.email}</strong>${lead.name ? html` <span class="muted">(${lead.name}${lead.role ? `, ${lead.role}` : ''})</span>` : lead.role ? html` <span class="muted">(${lead.role})</span>` : ''}</span>
        ${confidencePill(lead.confidence)}
        <span class="muted small">found via ${EMAIL_SOURCES[lead.emailSource] ?? lead.emailSource}</span>
      </div>
      <div class="draft" title="The start of the email; “Preview email” shows all of it">
        <label class="greeting" title="Name used in the greeting; leave empty for “Hi there,”">Hi <input type="text" name="name" value="${lead.greeting === 'there' ? '' : lead.greeting}" placeholder="there">,</label>
        ${lead.context?.before ? html`<p class="draft-text">${lead.context.before}</p>` : ''}
        <textarea name="line" rows="2" placeholder="No opening line yet. Write one, or use “Write opening lines” above.">${lead.personalizedLine ?? ''}</textarea>
        ${lead.context?.after ? html`<p class="draft-text muted">${lead.context.after}</p>` : ''}
      </div>
      ${lead.project
        ? html`<div class="muted small" title="Picked from templates/projects.json by the tech and topics on their site">Mentions your project: <strong>${lead.project.name}</strong>${lead.project.because.length ? ` (matches ${lead.project.because.join(', ')})` : ''}</div>`
        : ''}
      <footer>
        <div class="actions">
          ${view === 'review' ? html`<button class="btn btn-primary btn-sm" data-action="approve" ${lead.personalizedLine ? '' : 'disabled'} title="Needs an opening line">Approve</button>` : ''}
          ${view === 'ready' ? html`<button class="btn btn-sm" data-action="unapprove">Back to review</button>` : ''}
          ${view === 'rejected' ? html`<button class="btn btn-sm" data-action="restore">Restore</button>` : ''}
          <button class="btn btn-sm" data-action="preview">Preview email</button>
          ${c.jobsUrl ? html`<a class="btn btn-sm" href="${c.jobsUrl}" target="_blank" rel="noopener" title="Apply on their jobs or careers page too">Apply ↗</a>` : ''}
          ${view !== 'rejected' ? html`<button class="btn btn-sm btn-danger" data-action="reject">Reject</button>` : ''}
        </div>
        <div class="line-meta">
          <span class="pill ${sourceClass}" data-source>${sourceLabel}</span>
          <span class="muted small" data-words>${wordCount(lead.personalizedLine)} words</span>
        </div>
      </footer>
    </article>`;
}

function pager(data) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return html`
    <span class="muted">${fmt.number(data.total)} leads · page ${data.page} of ${pages}</span>
    <div class="actions">
      <button class="btn btn-sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>← Previous</button>
      <button class="btn btn-sm" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>Next →</button>
    </div>`;
}

function previewDrawer(preview) {
  return html`
    <button class="btn btn-sm close" data-action="close">Close ✕</button>
    <h1>Email preview</h1>
    <p class="muted small">Exactly what this contact would receive. Change the wording in <code>templates/initial.md</code>.</p>
    ${preview.setupIssues.length
      ? html`<div class="banner banner-warn"><div><strong>Fix before sending:</strong><ul>${preview.setupIssues.map((i) => html`<li>${i}</li>`)}</ul></div></div>`
      : ''}
    <dl class="kv">
      <dt>To</dt><dd>${preview.to}</dd>
      <dt>Subject</dt><dd><strong>${preview.subject}</strong></dd>
      <dt>Attachment</dt><dd>${preview.attachment ?? html`<span style="color:var(--bad)">none: no resume file at RESUME_PATH</span>`}</dd>
    </dl>
    <div class="email-body">${preview.text}</div>
    <p class="muted small">Sent as plain text with a simple HTML version.</p>
    <div class="actions">
      <button class="btn btn-sm" data-action="test-send" data-id="${preview.leadId}" title="Sends this exact email (with the resume) to your own GMAIL_USER, so you can see it in Gmail. Nothing changes for this lead.">Send me a test</button>
    </div>`;
}

function errorDrawer(message) {
  return html`
    <button class="btn btn-sm close" data-action="close">Close ✕</button>
    <h1>Can't build this email</h1>
    <div class="banner banner-error"><div>${message}</div></div>`;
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
      <div id="review-filters">${filterBar(cities, filters, minScore)}</div>
      <div class="lead-list" id="lead-list"><div class="card empty">Loading…</div></div>
      <div class="pager card" id="lead-pager"></div>
    </div>`.toString();
  // Handlers live on this page's element, so they disappear with it when you navigate away.
  const page = root.querySelector('.review-page');

  const list = page.querySelector('#lead-list');
  const pagerEl = page.querySelector('#lead-pager');
  let requestId = 0;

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
      list.innerHTML = data.items.length
        ? html`${data.items.map((lead) => leadCard(lead, filters.view, minScore))}`.toString()
        : html`<div class="card empty">${filters.view === 'review' ? 'Nothing left to review with these filters.' : 'No leads here yet.'}</div>`.toString();
      pagerEl.innerHTML = pager(data).toString();
      pagerEl.hidden = data.total <= data.pageSize;
    } catch (error) {
      list.innerHTML = html`<div class="card empty">${error.message}</div>`.toString();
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

  page.oninput = (event) => {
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
      page.querySelector('#review-filters').innerHTML = filterBar(cities, filters, minScore).toString();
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
      if (action === 'write') await writeLines({ city: cityName() });
      if (action === 'redo') await writeLines({ city: cityName(), redoFallback: true });
      if (action === 'approve-all') {
        const min = Number(page.querySelector('input[name="bulkMin"]').value);
        if (!Number.isInteger(min)) throw new Error('Enter a whole-number score');
        const { approved } = await api.approveAll(min, filters.city ? Number(filters.city) : undefined);
        toast(`Approved ${fmt.number(approved)} leads at companies scoring ${min}+`, 'success');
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
