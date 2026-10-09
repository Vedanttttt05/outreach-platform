import { startJob } from '../actions.js';
import { api } from '../api.js';
import { fmt, html, scoreBadge, toast, withBusy } from '../ui.js';
import { showCompany } from './companies.js';

const DEFAULTS = { q: '', city: '', minFit: '3', email: 'any', found: '', showContacted: '', page: '1' };

function readFilters(params) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, params.get(key) ?? value]));
}

function writeFilters(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value !== DEFAULTS[key]));
  history.replaceState(null, '', `#/linkedin${params.size ? `?${params}` : ''}`);
}

const external = (href, label, cls = 'btn btn-sm') => html`<a class="${cls}" href="${href}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;

/**
 * The LinkedIn part of a company: its page, people linked from its site, role searches, the
 * connection note and the "contacted" toggle. Used on this page and in the company drawer.
 */
export function linkedinBlock(companyId, li) {
  const length = li.note?.length ?? 0;
  return html`
    <div class="li-block" data-company="${companyId}">
      <div class="actions">
        ${li.url ? external(li.url, 'Company page', 'btn btn-sm btn-primary') : external(li.search.companies, 'Find company page')}
        ${external(li.search.hiring, 'HR & recruiters')}
        ${external(li.search.leaders, 'Founders & tech leads')}
      </div>
      ${li.people.length
        ? html`<div class="li-people">
            <span class="muted small">On their website:</span>
            ${li.people.map((p) => html`<a class="chip" href="${p.url}" target="_blank" rel="noopener noreferrer">${p.name ?? 'Profile'}${p.role ? ` · ${p.role}` : ''} ↗</a>`)}
          </div>`
        : ''}
      ${li.note !== null ? html`<textarea name="note" rows="2" aria-label="Connection note">${li.note}</textarea>` : ''}
      <div class="li-footer">
        <div class="li-status">${contactedStatus(li.contactedAt)}</div>
        ${li.note !== null
          ? html`<div class="li-note-meta">
              <span class="small ${length > li.noteLimit ? 'over' : 'muted'}" data-count title="LinkedIn allows ${li.noteLimit} characters in a connection note">${length} / ${li.noteLimit}</span>
              <button class="btn btn-sm" data-action="copy-note">Copy note</button>
            </div>`
          : ''}
      </div>
    </div>`;
}

function contactedStatus(contactedAt) {
  return contactedAt
    ? html`<span class="pill conf-high">contacted ${fmt.ago(contactedAt)}</span> <button class="btn btn-sm" data-action="li-contacted" data-value="false">Undo</button>`
    : html`<button class="btn btn-sm" data-action="li-contacted" data-value="true">Mark as contacted</button>`;
}

/** Handles the block's buttons and note counter inside `container` (a page or the drawer), once per element. */
export function bindLinkedinBlocks(container, { onContacted } = {}) {
  if (container.dataset.linkedinBound) return;
  container.dataset.linkedinBound = 'true';
  container.addEventListener('input', (event) => {
    if (!event.target.matches('.li-block textarea[name="note"]')) return;
    const block = event.target.closest('.li-block');
    const counter = block.querySelector('[data-count]');
    const limit = Number(counter.textContent.split('/')[1]);
    counter.textContent = `${event.target.value.length} / ${limit}`;
    counter.className = `small ${event.target.value.length > limit ? 'over' : 'muted'}`;
  });
  container.addEventListener('click', (event) => {
    const button = event.target.closest('.li-block button[data-action]');
    if (!button) return;
    const block = button.closest('.li-block');
    if (button.dataset.action === 'copy-note') {
      withBusy(button, async () => {
        await navigator.clipboard.writeText(block.querySelector('textarea[name="note"]').value);
        toast('Note copied. Paste it into "Add a note" when you connect.', 'success');
      });
    }
    if (button.dataset.action === 'li-contacted') {
      withBusy(button, async () => {
        const contacted = button.dataset.value === 'true';
        const { contactedAt } = await api.setLinkedinContacted(block.dataset.company, contacted);
        block.querySelector('.li-status').innerHTML = contactedStatus(contactedAt).toString();
        onContacted?.(block, contacted);
      });
    }
  });
}

function emailSummary(leads) {
  const live = leads.filter((l) => l.status !== 'REJECTED');
  if (leads.length === 0) return html`<span class="pill status-rejected">no email found</span>`;
  const best = (live[0] ?? leads[0]);
  return html`<span class="muted small">Email: ${best.email} (${best.confidence.toLowerCase()})${leads.length > 1 ? ` +${leads.length - 1}` : ''}</span>`;
}

function card(c, minScore) {
  const place = [c.locality && c.locality !== c.city ? c.locality : null, c.city].filter(Boolean).join(', ');
  return html`
    <article class="lead-card" data-id="${c.id}">
      <header>
        ${scoreBadge(c.score, minScore)}
        <div class="grow">
          <a href="#" class="company-name" data-action="company" data-company="${c.id}">${c.name}</a>
          <div class="muted small">${place || '—'}${c.website ? html` · <a href="${c.website}" target="_blank" rel="noopener">${c.domain ?? 'website'} ↗</a>` : ''} · fit ${c.fitScore}</div>
        </div>
        ${emailSummary(c.leads)}
      </header>
      ${c.techStack.length ? html`<div class="chips">${c.techStack.slice(0, 8).map((t) => html`<span class="chip">${t}</span>`)}</div>` : ''}
      ${linkedinBlock(c.id, c.linkedin)}
    </article>`;
}

function pager(data) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return html`
    <span class="muted">${fmt.number(data.total)} companies · page ${data.page} of ${pages}</span>
    <div class="actions">
      <button class="btn btn-sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''}>← Previous</button>
      <button class="btn btn-sm" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>Next →</button>
    </div>`;
}

export async function render(root, params) {
  const filters = readFilters(params);
  const cities = await api.cities();
  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;

  root.innerHTML = html`
    <div class="linkedin-page">
      <div class="page-header">
        <div>
          <h1>LinkedIn</h1>
          <p class="muted">Companies that fit, best first, with their LinkedIn page, people linked from their website, and searches for
            HR and founders at that company. Open them in your browser, connect, and paste the note. Nothing on LinkedIn is automated.</p>
        </div>
        <div class="actions">
          <button class="btn" data-action="collect" title="Reads the websites of the companies matching the city and fit filters again, to pick up their LinkedIn page and people (companies scored before this existed have none yet). Runs in the background, about a second per company.">Find LinkedIn links</button>
        </div>
      </div>
      <div class="filters">
        <input type="search" name="q" placeholder="Search company or domain" value="${filters.q}">
        <select name="city">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}</select>
        <label title="The score without the email rules: backend tech is 3, interns/freshers on the careers page 2, apps 1">Fit at least <input type="number" name="minFit" value="${filters.minFit}" style="width:70px"></label>
        <select name="email">
          ${option('any', 'With or without email', filters.email)}${option('without', 'No email found', filters.email)}${option('with', 'Has an email too', filters.email)}
        </select>
        <label><input type="checkbox" name="found" ${filters.found === 'true' ? 'checked' : ''}> Links LinkedIn on its site</label>
        <label><input type="checkbox" name="showContacted" ${filters.showContacted === 'true' ? 'checked' : ''}> Show contacted</label>
      </div>
      <div class="banner banner-error" id="note-banner" hidden></div>
      <div class="lead-list" id="li-list"><div class="card empty">Loading…</div></div>
      <div class="pager card" id="li-pager"></div>
    </div>`.toString();

  const page = root.querySelector('.linkedin-page');
  const list = page.querySelector('#li-list');
  const pagerEl = page.querySelector('#li-pager');
  const noteBanner = page.querySelector('#note-banner');
  let requestId = 0;

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    try {
      const data = await api.linkedin(filters);
      if (current !== requestId) return;
      list.innerHTML = data.items.length
        ? html`${data.items.map((c) => card(c, data.minScore))}`.toString()
        : html`<div class="card empty">No companies match. Lower "Fit at least", or score more companies.</div>`.toString();
      pagerEl.innerHTML = pager(data).toString();
      pagerEl.hidden = data.total <= data.pageSize;
      noteBanner.hidden = !data.noteError;
      noteBanner.textContent = data.noteError ? `templates/linkedin.md can't be used: ${data.noteError}` : '';
    } catch (error) {
      list.innerHTML = html`<div class="card empty">${error.message}</div>`.toString();
    }
  };

  bindLinkedinBlocks(page, {
    onContacted: (block, contacted) => {
      if (contacted && filters.showContacted !== 'true') {
        const card = block.closest('.lead-card');
        card.classList.add('removing');
        setTimeout(() => card.remove(), 250);
      }
    },
  });

  page.querySelector('.filters').oninput = (event) => {
    const { name, type, checked, value } = event.target;
    if (!name) return;
    filters[name] = type === 'checkbox' ? (checked ? 'true' : '') : value;
    filters.page = '1';
    clearTimeout(page.debounce);
    page.debounce = setTimeout(load, type === 'search' || type === 'number' ? 300 : 0);
  };

  page.addEventListener('click', (event) => {
    const pageButton = event.target.closest('button[data-page]');
    if (pageButton) {
      filters.page = pageButton.dataset.page;
      load();
      window.scrollTo({ top: 0 });
      return;
    }
    const companyLink = event.target.closest('[data-action="company"]');
    if (companyLink) {
      event.preventDefault();
      withBusy(null, () => showCompany(companyLink.dataset.company));
      return;
    }
    const collect = event.target.closest('[data-action="collect"]');
    if (collect) {
      const city = cities.find((c) => String(c.id) === filters.city)?.name;
      withBusy(collect, () => startJob({ type: 'enrich', minFit: Number(filters.minFit) || 0, city }));
    }
  });

  await load();
}
