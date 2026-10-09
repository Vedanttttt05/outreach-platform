import { rescoreCompany } from '../actions.js';
import { api } from '../api.js';
import { closeDrawer, confidencePill, fmt, html, openDrawer, scoreBadge, statusPill, withBusy } from '../ui.js';
import { bindLinkedinBlocks, linkedinBlock } from './linkedin.js';

const DEFAULTS = { q: '', city: '', source: '', status: 'all', kind: 'all', minScore: '', hasEmail: '', sort: 'score', page: '1' };
const SOURCES = ['OVERTURE', 'OVERPASS', 'YC', 'FOURSQUARE', 'GEOAPIFY', 'GITHUB', 'MCA', 'CSV'];

function readFilters(params) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, params.get(key) ?? value]));
}

/** Keeps filters in the URL (shareable, back button works) without re-rendering the whole page. */
function writeFilters(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([key, value]) => value !== DEFAULTS[key]));
  const hash = `#/companies${params.size ? `?${params}` : ''}`;
  history.replaceState(null, '', hash);
}

function contactsCell(c) {
  const leads = c.leads.filter((l) => l.status !== 'REJECTED');
  if (leads.length > 0) {
    return html`${leads.map((l) => html`<div class="small">${confidencePill(l.confidence)} ${l.email}</div>`)}`;
  }
  if (c.leads.length > 0) return html`<span class="muted small">${c.leads.length} below min score</span>`;
  if (c.listingEmails.length > 0) return html`<span class="muted small" title="${c.listingEmails.join(', ')}">${c.listingEmails.length} from listing</span>`;
  return html`<span class="muted small">—</span>`;
}

/** Product company, hiring now, LinkedIn found: small badges after the name. */
export function companyBadges(c) {
  return html`${c.product ? html` <span class="badge badge-product" title="Builds its own product (YC, or the AI check says so)">Product</span>` : ''}${c.hiring ? html` <span class="badge badge-hiring" title="Hiring now">Hiring</span>` : ''}${c.hasLinkedin ? html` <span class="chip li-chip" title="Its website links its LinkedIn page or people">in</span>` : ''}`;
}

function rows(data) {
  if (data.items.length === 0) return html`<tr><td colspan="7" class="empty">No companies match these filters.</td></tr>`;
  return data.items.map(
    (c) => html`<tr class="clickable" data-id="${c.id}">
      <td>${scoreBadge(c.score, data.minScore)}</td>
      <td>
        <div class="company-name">${c.name}${companyBadges(c)}</div>
        <div class="muted small">${[c.locality, c.domain].filter(Boolean).join(' · ') || '—'}</div>
        ${c.enrichError ? html`<div class="small" style="color:var(--mid)">${c.enrichError}</div>` : ''}
      </td>
      <td>${c.city ?? '—'}</td>
      <td>${contactsCell(c)}</td>
      <td class="small">${c.phone ? c.phone.split(';')[0] : '—'}</td>
      <td><div class="chips">${c.techStack.slice(0, 4).map((t) => html`<span class="chip">${t}</span>`)}${c.techStack.length > 4 ? html`<span class="chip">+${c.techStack.length - 4}</span>` : ''}</div></td>
      <td class="small muted">${c.source.toLowerCase()}</td>
    </tr>`,
  );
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

const COMPANY_KINDS = {
  software_products: 'builds its own software products',
  software_services: 'builds software for clients',
  it_hardware_networking: 'IT hardware, networking or maintenance',
  training_institute: 'training institute or course seller',
  staffing_recruitment: 'staffing or recruitment agency',
  marketing_agency: 'marketing agency',
  other: 'not a software business',
  unclear: 'unclear from the website',
};

function fitNote(c) {
  if (!c.enrichedAt) return '';
  const verdict = c.fitCheck;
  return html`
    <p class="small muted">Fit score, ignoring which contacts were found: <strong>${c.fitScore}</strong>.</p>
    ${verdict
      ? html`<p class="small muted">AI check by ${verdict.model} (${fmt.ago(verdict.checkedAt)}): ${COMPANY_KINDS[verdict.kind] ?? verdict.kind}${verdict.backendWork ? ', with backend work' : ''}. ${verdict.reason}</p>`
      : ''}`;
}

function breakdownList(company) {
  const items = Array.isArray(company.scoreBreakdown) ? company.scoreBreakdown : [];
  if (!company.enrichedAt) return html`<p class="muted">Not scored yet.</p>`;
  if (items.length === 0) return html`<p class="muted">No scoring rule matched (score 0).</p>`;
  return html`<ul class="breakdown">${items.map(
    (item) => html`<li><span class="pts ${item.points > 0 ? 'plus' : 'minus'}">${item.points > 0 ? '+' : ''}${item.points}</span>
      <span><strong>${item.rule}</strong>${item.detail ? html`<div class="muted small">${item.detail}</div>` : ''}</span></li>`,
  )}</ul>`;
}

function detail(c) {
  const mapLink = c.lat && c.lng ? `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=17/${c.lat}/${c.lng}` : null;
  return html`
    <button class="btn btn-sm close" data-action="close">Close ✕</button>
    <h1>${c.name}${companyBadges({ ...c, hasLinkedin: false })}</h1>
    <p class="muted">${[c.locality, c.city].filter(Boolean).join(' · ')}</p>
    <div class="actions" style="margin:12px 0">
      ${scoreBadge(c.enrichedAt ? c.score : null, c.minScore)}
      ${c.website ? html`<a class="btn btn-sm" href="${c.website}" target="_blank" rel="noopener">Website ↗</a>` : ''}
      ${c.jobsUrl ? html`<a class="btn btn-sm" href="${c.jobsUrl}" target="_blank" rel="noopener" title="Their jobs or careers page">Apply ↗</a>` : ''}
      ${mapLink ? html`<a class="btn btn-sm" href="${mapLink}" target="_blank" rel="noopener">Map ↗</a>` : ''}
      <button class="btn btn-sm btn-primary" data-action="rescore" data-id="${c.id}">${c.enrichedAt ? 'Re-score' : 'Score now'}</button>
    </div>
    ${c.enrichError ? html`<p class="small" style="color:var(--mid)">${c.enrichError}</p>` : ''}

    <h3>Why this score</h3>
    ${breakdownList(c)}
    ${fitNote(c)}

    <h3>Contacts</h3>
    ${c.leads.length === 0
      ? html`<p class="muted">No contacts yet${c.enrichedAt ? '' : ' (score the company to find some)'}.</p>`
      : html`<table><thead><tr><th>Email</th><th>Confidence</th><th>Status</th><th>Found via</th></tr></thead><tbody>
          ${c.leads.map((l) => html`<tr><td>${l.email}${l.name ? html`<div class="muted small">${l.name}${l.role ? ` · ${l.role}` : ''}</div>` : ''}</td><td>${confidencePill(l.confidence)}</td><td>${statusPill(l.status)}</td><td class="small muted">${l.emailSource.toLowerCase().replace('_', ' ')}</td></tr>`)}
        </tbody></table>`}

    <h3>LinkedIn</h3>
    ${linkedinBlock(c.id, c.linkedin)}

    <h3>Details</h3>
    <dl class="kv">
      <dt>Website</dt><dd>${c.website ?? '—'}</dd>
      <dt>Phone</dt><dd>${c.phone ?? '—'}</dd>
      <dt>Address</dt><dd>${c.address ?? '—'}</dd>
      <dt>Careers page</dt><dd>${c.jobsUrl ? html`<a href="${c.jobsUrl}" target="_blank" rel="noopener">${c.jobsUrl}</a>` : c.hasCareersPage ? 'Yes' : 'Not found'}${c.mentionsInternship ? ' · mentions interns/freshers' : ''}</dd>
      <dt>Tech</dt><dd><div class="chips">${c.techStack.length ? c.techStack.map((t) => html`<span class="chip">${t}</span>`) : '—'}</div></dd>
      <dt>Listing emails</dt><dd>${c.discoveredEmails.length ? c.discoveredEmails.join(', ') : '—'}</dd>
      <dt>Found via</dt><dd>${c.source.toLowerCase()}</dd>
      <dt>Discovered</dt><dd>${fmt.date(c.discoveredAt)}</dd>
      <dt>Scored</dt><dd>${fmt.date(c.enrichedAt)}</dd>
    </dl>
    ${c.description ? html`<h3>Description</h3><p>${c.description}</p>` : ''}
    ${c.homepageText ? html`<h3>Homepage text</h3><div class="excerpt">${c.homepageText}</div>` : ''}`;
}

export async function showCompany(id) {
  const company = await api.company(id);
  openDrawer(detail(company));
  const drawer = document.getElementById('drawer');
  bindLinkedinBlocks(drawer);
  drawer.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    if (button.dataset.action === 'close') closeDrawer();
    if (button.dataset.action === 'rescore') withBusy(button, () => rescoreCompany(Number(button.dataset.id)));
  };
}

export async function render(root, params) {
  const filters = readFilters(params);
  const cities = await api.cities();

  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;
  root.innerHTML = html`
    <div class="page-header">
      <div>
        <h1>Companies</h1>
        <p class="muted">Highest score first. Click a company to see why it scored that way and who to contact.</p>
      </div>
    </div>
    <div class="filters">
      <input type="search" name="q" placeholder="Search name, domain, locality or tech (e.g. Node.js)" value="${filters.q}">
      <select name="city">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}</select>
      <select name="status">
        ${option('all', 'All', filters.status)}${option('qualified', 'Qualified', filters.status)}${option('scored', 'Scored', filters.status)}
        ${option('below', 'Below min score', filters.status)}${option('pending', 'Not scored yet', filters.status)}
      </select>
      <select name="kind">${option('all', 'All kinds', filters.kind)}${option('product', 'Product companies', filters.kind)}${option('hiring', 'Hiring now', filters.kind)}</select>
      <select name="source">${option('', 'All sources', filters.source)}${SOURCES.map((s) => option(s, s.toLowerCase(), filters.source))}</select>
      <input type="number" name="minScore" placeholder="Min score" value="${filters.minScore}" style="width:110px">
      <label><input type="checkbox" name="hasEmail" ${filters.hasEmail === 'true' ? 'checked' : ''}> Has email</label>
      <select name="sort">${option('score', 'Sort: score', filters.sort)}${option('name', 'Sort: name', filters.sort)}${option('newest', 'Sort: newest', filters.sort)}</select>
    </div>
    <div class="card flush">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Score</th><th>Company</th><th>City</th><th>Contacts</th><th>Phone</th><th>Tech</th><th>Source</th></tr></thead>
          <tbody id="company-rows"><tr><td colspan="7" class="empty">Loading…</td></tr></tbody>
        </table>
      </div>
      <div class="pager" id="pager"></div>
    </div>`.toString();

  const tbody = root.querySelector('#company-rows');
  const pagerEl = root.querySelector('#pager');
  let requestId = 0;

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    try {
      const data = await api.companies({ ...filters, hasEmail: filters.hasEmail === 'true' ? 'true' : '' });
      if (current !== requestId) return; // a newer filter change won
      tbody.innerHTML = html`${rows(data)}`.toString();
      pagerEl.innerHTML = pager(data).toString();
    } catch (error) {
      tbody.innerHTML = html`<tr><td colspan="7" class="empty">${error.message}</td></tr>`.toString();
    }
  };

  let debounce;
  root.querySelector('.filters').oninput = (event) => {
    const { name, type, checked, value } = event.target;
    if (!name) return;
    filters[name] = type === 'checkbox' ? (checked ? 'true' : '') : value;
    filters.page = '1';
    clearTimeout(debounce);
    debounce = setTimeout(load, type === 'search' || type === 'number' ? 300 : 0);
  };

  root.querySelector('.card').onclick = (event) => {
    const pageButton = event.target.closest('button[data-page]');
    if (pageButton) {
      filters.page = pageButton.dataset.page;
      load();
      window.scrollTo({ top: 0 });
      return;
    }
    if (event.target.closest('a')) return;
    const row = event.target.closest('tr[data-id]');
    if (row) withBusy(null, () => showCompany(row.dataset.id));
  };

  await load();
}

