import { rescoreCompany } from '../actions.js';
import { api } from '../api.js';
import { closeDrawer, confidencePill, drawerClose, emptyState, fmt, html, icon, loading, openDrawer, pagerBar, scoreBadge, statusPill, toast, withBusy } from '../ui.js';
import { bindLinkedinBlocks, linkedinBlock } from './linkedin.js';

/** Where the field has company types (software), the list comes in the order emails go out; see render. */
const DEFAULTS = { q: '', city: '', source: '', status: 'all', kind: 'all', minScore: '', hasEmail: '', sort: 'score', page: '1' };
const SOURCES = ['OVERTURE', 'OVERPASS', 'YC', 'WIKIDATA', 'HN', 'FOURSQUARE', 'GEOAPIFY', 'GITHUB', 'MCA', 'CSV', 'MANUAL'];
const COLUMNS = 6;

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
    return html`${leads.slice(0, 2).map((l) => html`<div class="contact-line">${confidencePill(l.confidence)}<span>${l.email}</span></div>`)}
      ${leads.length > 2 ? html`<div class="muted small">+${leads.length - 2} more</div>` : ''}`;
  }
  if (c.leads.length > 0) return html`<span class="muted small">${c.leads.length} below min score</span>`;
  if (c.listingEmails.length > 0) return html`<span class="muted small" title="${c.listingEmails.join(', ')}">${c.listingEmails.length} from listing</span>`;
  return html`<span class="muted small">—</span>`;
}

/** The types worth a badge besides "Product"; most companies are unclear, so that one only shows where it matters. */
const TYPE_BADGES = {
  AGENCY: html`<span class="badge badge-plain" title="Builds software for clients">Agency</span>`,
  LARGE: html`<span class="badge badge-plain" title="Too big for a cold email: apply on its site">Big company</span>`,
};

/** Its own website says that it has shut down, and you didn't say otherwise: nobody there is emailed. */
export const hasShutDown = (c) => Boolean(c.closedNotice && !c.openByYouAt);
export const closedBadge = (c) => (hasShutDown(c) ? html`<span class="badge badge-closed" title="Its website says: “${c.closedNotice}” Nobody there is emailed.">Shut down</span>` : '');

function hiringBadge(c) {
  const openings = c.openings ?? [];
  if (openings.length === 0) return c.hiring ? html`<span class="badge badge-hiring" title="Hiring now">Hiring</span>` : '';
  return html`<span class="badge badge-hiring" title="Open for you: ${openings.map((o) => o.title).join(', ')}">${openings.length === 1 ? 'Opening' : `${openings.length} openings`}</span>`;
}

/** Shut down, YC startup or own product, agency, hiring now, applied, LinkedIn found: small badges after the name. */
export function companyBadges(c) {
  const yc = Boolean(c.yc ?? c.productCompany);
  // A product the AI check names and the site backs up (pricing, sign-up...); YC startups get their own badge.
  const product = !yc && (c.type ? c.type === 'PRODUCT' : Boolean(c.productName));
  const type = TYPE_BADGES[c.type] ?? '';
  const closed = closedBadge(c);
  const hiring = hiringBadge(c);
  if (!closed && !yc && !product && !type && !hiring && !c.appliedAt && !c.hasLinkedin && !c.pickedAt) return '';
  return html`<span class="badges">${closed}${c.pickedAt ? html`<span class="badge badge-picked" title="You added it yourself ${fmt.ago(c.pickedAt)}: it's queued whatever its score">Yours</span>` : ''}${yc ? html`<span class="badge badge-yc" title="A Y Combinator startup: builds its own product">YC</span>` : ''}${product ? html`<span class="badge badge-product" title="${c.productName ? `Sells its own product: ${c.productName}` : 'Builds its own product'}">Product</span>` : ''}${type}${hiring}${c.appliedAt ? html`<span class="badge badge-applied" title="You applied ${fmt.ago(c.appliedAt)}">Applied</span>` : ''}${c.hasLinkedin ? html`<span class="li-mark" title="Its website links its LinkedIn page or people">in</span>` : ''}</span>`;
}

/** "Mark applied" next to an Apply link, or when you applied with an undo. */
export function appliedControl(c) {
  return c.appliedAt
    ? html`<span class="applied" data-applied="${c.id}"><span class="pill conf-high">${icon('check')}applied ${fmt.ago(c.appliedAt)}</span><button class="btn btn-sm btn-ghost" data-action="applied" data-company="${c.id}" data-value="false">Undo</button></span>`
    : html`<span class="applied" data-applied="${c.id}"><button class="btn btn-sm btn-ghost" data-action="applied" data-company="${c.id}" data-value="true" title="Note that you applied on their jobs page">${icon('check')}Mark applied</button></span>`;
}

/** Saves the applied mark and swaps the control in place. */
export async function toggleApplied(button) {
  const { appliedAt } = await api.setApplied(button.dataset.company, button.dataset.value === 'true');
  const holder = button.closest('[data-applied]');
  holder.outerHTML = appliedControl({ id: Number(button.dataset.company), appliedAt }).toString();
  toast(appliedAt ? 'Marked as applied' : 'Applied mark removed', 'success');
}

/** Companies outside your cities ("Remote / India"), in fields that look for them; `outside` is your country. */
export const outsideOption = ({ outside }, current) =>
  outside ? html`<option value="outside" ${current === 'outside' ? 'selected' : ''} title="Outside your cities, and ones you added without a city">Remote / ${outside}</option>` : '';

function rows(data) {
  if (data.items.length === 0) {
    return html`<tr><td colspan="${COLUMNS}">${emptyState('search', 'No companies match these filters', 'Clear the search or pick another city, status or kind.')}</td></tr>`;
  }
  return data.items.map(
    (c) => html`<tr class="clickable" data-id="${c.id}">
      <td>${scoreBadge(c.score, data.minScore)}</td>
      <td>
        <div class="name-line"><span class="company-name">${c.name}</span>${companyBadges(c)}</div>
        <div class="sub-line">${[c.locality, c.domain].filter(Boolean).join(' · ') || '—'}</div>
        ${c.enrichError ? html`<div class="sub-line warn-text" title="Why the site couldn't be read">${c.enrichError}</div>` : ''}
      </td>
      <td>${c.city ?? '—'}</td>
      <td>${contactsCell(c)}</td>
      <td><div class="chips">${c.techStack.slice(0, 4).map((t) => html`<span class="chip">${t}</span>`)}${c.techStack.length > 4 ? html`<span class="chip chip-more">+${c.techStack.length - 4}</span>` : ''}</div></td>
      <td><span class="tag">${c.source.toLowerCase()}</span></td>
    </tr>`,
  );
}

function fitNote(c) {
  if (!c.enrichedAt) return '';
  const verdict = c.fitCheck;
  return html`
    <p class="note">Fit score, ignoring which contacts were found: <strong>${c.fitScore}</strong>.</p>
    ${verdict
      ? html`<p class="note">AI check by ${verdict.model} (${fmt.ago(verdict.checkedAt)}): ${verdict.label}${verdict.relevantWork ? `, with ${verdict.work}` : ''}. ${verdict.reason}</p>`
      : ''}`;
}

const TYPE_LABELS = {
  PRODUCT: 'It sells its own product.',
  AGENCY: 'It builds software for clients.',
  OTHER: 'It’s in another line of business.',
  LARGE: 'It’s too big to answer a cold email, so it never gets one. Apply on its site instead.',
};

/** What it is, with your say: a wrong guess is put right here, and counts at once. Null in fields without types. */
function typeSection(c) {
  if (!c.type) return '';
  const say = (type, label) => html`<button class="btn btn-sm" data-action="type" data-type="${type}">${label}</button>`;
  const label = TYPE_LABELS[c.type] ?? (c.productSignals ? 'Its site doesn’t say clearly whether it sells its own product or works for clients.' : 'Not clear yet: its site hasn’t been read for this.');
  const yours = c.typeByYou && c.type !== 'LARGE';
  return html`<section class="section">
    <h3 class="section-title">What it is</h3>
    <p>${label}${yours ? html` <span class="muted">You said so.</span>` : ''}${c.emailAnyway ? html` <span class="muted">You chose to email it anyway.</span>` : ''}</p>
    ${c.type === 'LARGE'
      ? ''
      : html`<div class="actions">
          ${c.type === 'PRODUCT' ? '' : say('PRODUCT', 'It’s a product company')}${c.type === 'AGENCY' ? '' : say('AGENCY', 'It’s an agency')}
          ${yours ? html`<button class="btn btn-sm btn-ghost" data-action="type" data-type="">Undo my answer</button>` : ''}
          ${c.emailAnyway ? html`<button class="btn btn-sm btn-ghost" data-action="email-anyway" data-value="false">Don’t email it anyway</button>` : ''}
        </div>`}
  </section>`;
}

/** What its website says about having shut down, with your say: it may be wrong, or misread. In every field. */
function closedSection(c) {
  if (!c.closedNotice) return '';
  const closed = hasShutDown(c);
  return html`<section class="section">
    <h3 class="section-title">Has it shut down?</h3>
    <p>Its website says: “${c.closedNotice}” ${closed ? 'So nobody there is emailed.' : html`<span class="muted">You said it’s still open, so it gets its emails.</span>`}</p>
    <div class="actions">${closed
      ? html`<button class="btn btn-sm" data-action="still-open" data-value="true">It’s still open</button>`
      : html`<button class="btn btn-sm btn-ghost" data-action="still-open" data-value="false">Undo my answer</button>`}</div>
  </section>`;
}

/** The jobs there for you, each with its own link when the source gave one. */
function openingsSection(c) {
  if (!c.openings?.length) return '';
  return html`<section class="section">
    <h3 class="section-title">Openings for you</h3>
    <ul class="openings">${c.openings.map((o) => {
      const url = o.url ?? c.jobsUrl;
      return html`<li class="opening"><div class="grow"><strong>${o.title}</strong>${o.location ? html`<div class="sub-line">${o.location}</div>` : ''}</div>
        ${url ? html`<a class="btn btn-sm" href="${url}" target="_blank" rel="noopener">${icon('briefcase')}Apply</a>` : ''}</li>`;
    })}</ul>
  </section>`;
}

/** What the site shows of a product or of an agency, and the product the AI check named. */
function productNote(c) {
  const signals = c.productSignals;
  const named = c.fitCheck?.product;
  if (c.productCompany) return 'A YC startup';
  if (c.productName) {
    return html`Sells <strong>${c.productName}</strong> <span class="muted small">(named by the AI check; the site shows ${(signals?.product ?? []).join(', ')})</span>`;
  }
  if (!signals) return 'Not checked yet: re-score the company to look at its site';
  const product = signals.product.length ? `product signs: ${signals.product.join(', ')}` : 'no product signs';
  const agency = signals.agency.length ? `agency signs: ${signals.agency.join(', ')}` : 'no agency signs';
  const why = !signals.namesCompany
    ? ' The site doesn’t name the company, so it may be someone else’s.'
    : named
      ? ` The AI check named “${named}”, but the site doesn’t back it up.`
      : '';
  return html`None confirmed <span class="muted small">(${product}; ${agency}.${why})</span>`;
}

const signed = (points) => `${points > 0 ? '+' : ''}${points}`;
const pointsClass = (points) => (points > 0 ? 'plus' : points < 0 ? 'minus' : 'zero');

function breakdownList(company) {
  const items = Array.isArray(company.scoreBreakdown) ? company.scoreBreakdown : [];
  if (!company.enrichedAt) return html`<p class="muted">Not scored yet.</p>`;
  if (items.length === 0) return html`<p class="muted">No scoring rule matched (score 0).</p>`;
  return html`<ul class="breakdown">
    ${items.map(
      (item) => html`<li><span class="pts ${pointsClass(item.points)}">${signed(item.points)}</span>
        <span><strong>${item.rule}</strong>${item.detail ? html`<div class="muted small">${item.detail}</div>` : ''}</span></li>`,
    )}
    <li class="total"><span class="pts ${pointsClass(company.score)}">${company.score}</span><span>Score <span class="muted small">· qualifies at ${company.minScore}</span></span></li>
  </ul>`;
}

function detail(c) {
  const mapLink = c.lat && c.lng ? `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=17/${c.lat}/${c.lng}` : null;
  const place = [c.locality && c.locality !== c.city ? c.locality : null, c.city].filter(Boolean).join(', ');
  return html`
    ${drawerClose()}
    <div class="drawer-head">
      <span class="score-lg">${scoreBadge(c.enrichedAt ? c.score : null, c.minScore)}</span>
      <div class="grow">
        <div class="name-line"><h1>${c.name}</h1>${companyBadges({ ...c, hasLinkedin: false })}</div>
        <div class="sub-line">${[place, c.domain].filter(Boolean).join(' · ') || '—'}</div>
      </div>
    </div>
    <div class="actions top">
      <button class="btn btn-sm btn-primary" data-action="rescore" data-id="${c.id}">${icon('refresh')}${c.enrichedAt ? 'Re-score' : 'Score now'}</button>
      ${c.website ? html`<a class="btn btn-sm" href="${c.website}" target="_blank" rel="noopener">${icon('globe')}Website</a>` : ''}
      ${c.jobsUrl ? html`<a class="btn btn-sm" href="${c.jobsUrl}" target="_blank" rel="noopener" title="Their jobs or careers page">${icon('briefcase')}Apply</a>` : ''}
      ${mapLink ? html`<a class="btn btn-sm" href="${mapLink}" target="_blank" rel="noopener">${icon('map')}Map</a>` : ''}
      ${c.jobsUrl || c.appliedAt ? appliedControl(c) : ''}
    </div>
    ${c.enrichError ? html`<div class="banner banner-warn">${icon('alert')}<div>${c.enrichError}</div></div>` : ''}

    ${openingsSection(c)}
    ${closedSection(c)}
    ${typeSection(c)}

    <section class="section">
      <h3 class="section-title">Why this score</h3>
      ${breakdownList(c)}
      ${fitNote(c)}
    </section>

    <section class="section">
      <h3 class="section-title">Contacts</h3>
      ${c.leads.length === 0
        ? html`<p class="muted">No contacts yet${c.enrichedAt ? '' : ' (score the company to find some)'}.</p>`
        : html`<div class="bordered"><table class="mini-table"><thead><tr><th>Email</th><th>Confidence</th><th>Status</th><th>Found via</th></tr></thead><tbody>
            ${c.leads.map((l) => html`<tr><td>${l.email}${l.name ? html`<div class="muted small">${l.name}${l.role ? ` · ${l.role}` : ''}</div>` : ''}</td><td>${confidencePill(l.confidence)}</td><td>${statusPill(l.status)}</td><td class="small muted">${l.emailSource.toLowerCase().replace('_', ' ')}</td></tr>`)}
          </tbody></table></div>`}
    </section>

    <section class="section">
      <h3 class="section-title">LinkedIn</h3>
      ${linkedinBlock(c.id, c.linkedin)}
    </section>

    <section class="section">
      <h3 class="section-title">Details</h3>
      <dl class="kv">
        <dt>Website</dt><dd>${c.website ? html`<a href="${c.website}" target="_blank" rel="noopener">${c.website}</a>` : '—'}</dd>
        ${c.productField ? html`<dt>Product</dt><dd>${productNote(c)}</dd>` : ''}
        <dt>Phone</dt><dd>${c.phone ?? '—'}</dd>
        <dt>Address</dt><dd>${c.address ?? '—'}</dd>
        <dt>Careers page</dt><dd>${c.jobsUrl ? html`<a href="${c.jobsUrl}" target="_blank" rel="noopener">${c.jobsUrl}</a>` : c.hasCareersPage ? 'Yes' : 'Not found'}${c.mentionsInternship ? ' · mentions interns/freshers' : ''}</dd>
        <dt>Tech</dt><dd><div class="chips">${c.techStack.length ? c.techStack.map((t) => html`<span class="chip">${t}</span>`) : '—'}</div></dd>
        <dt>Listing emails</dt><dd>${c.discoveredEmails.length ? c.discoveredEmails.join(', ') : '—'}</dd>
        <dt>Found via</dt><dd>${c.source.toLowerCase()}</dd>
        <dt>Discovered</dt><dd>${fmt.date(c.discoveredAt)}</dd>
        <dt>Scored</dt><dd>${fmt.date(c.enrichedAt)}</dd>
      </dl>
    </section>
    ${c.description ? html`<section class="section"><h3 class="section-title">Description</h3><p>${c.description}</p></section>` : ''}
    ${c.homepageText ? html`<section class="section"><h3 class="section-title">Homepage text</h3><div class="excerpt">${c.homepageText}</div></section>` : ''}`;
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
    if (button.dataset.action === 'applied') withBusy(button, () => toggleApplied(button));
    if (button.dataset.action === 'type') {
      withBusy(button, async () => {
        await sayType(id, button.dataset.type || null);
        await showCompany(id);
      });
    }
    if (button.dataset.action === 'still-open') {
      withBusy(button, async () => {
        await sayStillOpen(id, button.dataset.value === 'true');
        await showCompany(id);
      });
    }
    if (button.dataset.action === 'email-anyway') {
      withBusy(button, async () => {
        await api.setEmailAnyway(id, button.dataset.value === 'true');
        window.dispatchEvent(new CustomEvent('leads:changed'));
        await showCompany(id);
      });
    }
  };
}

/** Your word on what a company is (null takes it back): its score and its place in the order follow at once. */
export async function sayType(id, type) {
  await api.setCompanyType(id, type);
  toast({ PRODUCT: 'Noted: a product company', AGENCY: 'Noted: an agency' }[type] ?? 'Taken back: its site decides again', 'success');
  window.dispatchEvent(new CustomEvent('leads:changed'));
}

/** Your word that a company is still open, whatever its website says (false takes it back). */
export async function sayStillOpen(id, open) {
  await api.setStillOpen(id, open);
  toast(open ? 'Noted: it’s still open, so it can be emailed again' : 'Taken back: nobody there is emailed', 'success');
  window.dispatchEvent(new CustomEvent('leads:changed'));
}

export async function render(root, params) {
  const [cities, targeting] = await Promise.all([api.cities(), api.targeting()]);
  const types = targeting.available;
  DEFAULTS.sort = types ? 'best' : 'score';
  const filters = readFilters(params);

  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;
  root.innerHTML = html`
    <div class="page-header">
      <div>
        <h1>Companies</h1>
        <p>${types ? 'Yours come first, then product companies by score, and agencies last.' : 'Highest score first.'} Click a company to see why it scored that way and who to contact.</p>
      </div>
    </div>
    <div class="toolbar filters">
      <input type="search" name="q" placeholder="Search name, domain, locality or tech" value="${filters.q}">
      <select name="city" title="City">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}${outsideOption(targeting, filters.city)}</select>
      <select name="status" title="Status">
        ${option('all', 'Any status', filters.status)}${option('qualified', 'Qualified', filters.status)}${option('scored', 'Scored', filters.status)}
        ${option('below', 'Below min score', filters.status)}${option('pending', 'Not scored yet', filters.status)}
      </select>
      <select name="kind" title="Kind of company">${option('all', 'All kinds', filters.kind)}${option('product', 'Product companies', filters.kind)}${types ? html`${option('agency', 'Agencies', filters.kind)}${option('unclear', 'Unclear', filters.kind)}` : ''}${option('hiring', 'Hiring now', filters.kind)}${types ? option('openings', 'With an opening for you', filters.kind) : ''}${option('applied', 'Applied', filters.kind)}${option('picked', 'Added by you', filters.kind)}</select>
      <select name="source" title="Found via">${option('', 'All sources', filters.source)}${SOURCES.map((s) => option(s, s.toLowerCase(), filters.source))}</select>
      <input type="number" name="minScore" placeholder="Min score" value="${filters.minScore}" style="width:104px">
      <label><input type="checkbox" name="hasEmail" ${filters.hasEmail === 'true' ? 'checked' : ''}> Has email</label>
      <select name="sort" title="Sort">${types ? option('best', 'Sort: best first', filters.sort) : ''}${option('score', 'Sort: score', filters.sort)}${option('name', 'Sort: name', filters.sort)}${option('newest', 'Sort: newest', filters.sort)}</select>
    </div>
    <div class="card flush">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Score</th><th>Company</th><th>City</th><th>Contacts</th><th>Tech</th><th>Source</th></tr></thead>
          <tbody id="company-rows"><tr><td colspan="${COLUMNS}">${loading()}</td></tr></tbody>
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
      pagerEl.innerHTML = pagerBar(data, ['company', 'companies']).toString();
    } catch (error) {
      tbody.innerHTML = html`<tr><td colspan="${COLUMNS}">${emptyState('alert', "Couldn't load companies", error.message)}</td></tr>`.toString();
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
