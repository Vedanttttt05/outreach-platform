import { startJob } from '../actions.js';
import { api } from '../api.js';
import { confidencePill, emptyState, fmt, html, icon, loading, pagerBar, progressBar, scoreBadge, toast, withBusy } from '../ui.js';
import { closedBadge, outsideOption, showCompany } from './companies.js';

const DEFAULTS = { view: 'today', q: '', city: '', minFit: '3', email: 'any', found: '', showContacted: '', page: '1' };

/** Why a company is on today's list. */
const REASONS = {
  bounced: 'Your email to them bounced.',
  approved: 'You approved them, but no mailbox there can be confirmed, so no email goes out.',
  unconfirmed: 'No mailbox there can be confirmed, so no email goes out.',
  shared: 'They only publish a shared inbox (info@, sales@).',
  no_email: 'They publish no email address.',
};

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
        ${li.url ? external(li.url, 'Company page', 'btn btn-sm btn-li') : external(li.search.companies, 'Find company page')}
        ${external(li.search.hiring, 'HR & recruiters')}
        ${external(li.search.leaders, 'Founders & leads')}
      </div>
      ${li.people.length
        ? html`<div class="li-people">
            <span class="muted small">On their website:</span>
            ${li.people.map((p) => html`<a class="chip" href="${p.url}" target="_blank" rel="noopener noreferrer">${p.name ?? 'Profile'}${p.role ? ` · ${p.role}` : ''} ↗</a>`)}
          </div>`
        : ''}
      ${li.note !== null ? html`<textarea name="note" rows="1" aria-label="Connection note">${li.note}</textarea>` : ''}
      <div class="li-footer">
        <div class="li-status">${contactedStatus(li.contactedAt)}</div>
        ${li.note !== null
          ? html`<div class="li-note-meta">
              <span class="small ${length > li.noteLimit ? 'over' : 'muted'}" data-count title="LinkedIn allows ${li.noteLimit} characters in a connection note">${length} / ${li.noteLimit}</span>
              <button class="btn btn-sm" data-action="copy-note">${icon('copy')}Copy note</button>
            </div>`
          : ''}
      </div>
    </div>`;
}

function contactedStatus(contactedAt) {
  return contactedAt
    ? html`<span class="pill conf-high">${icon('check')}contacted ${fmt.ago(contactedAt)}</span> <button class="btn btn-sm btn-ghost" data-action="li-contacted" data-value="false">Undo</button> <button class="btn btn-sm" data-action="li-replied" title="Starts a conversation on the Outreach page; no emails go to this company">${icon('reply')}They replied</button>`
    : html`<button class="btn btn-sm" data-action="li-contacted" data-value="true">${icon('check')}Mark as contacted</button>`;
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
    if (button.dataset.action === 'li-replied') {
      withBusy(button, async () => {
        await api.startConversation(block.dataset.company, 'linkedin');
        block.querySelector('.li-status').innerHTML = html`<a class="pill conf-high" href="#/outreach?view=replied">in conversation</a>`.toString();
        toast('Added to your conversations on the Outreach page', 'success');
        window.dispatchEvent(new CustomEvent('leads:changed'));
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
  const best = live[0] ?? leads[0];
  return html`<span class="email-hint" title="The best address found for this company">${icon('mail')}${best.email}${confidencePill(best.confidence)}${leads.length > 1 ? ` +${leads.length - 1}` : ''}</span>`;
}

function card(c, minScore) {
  const place = [c.locality && c.locality !== c.city ? c.locality : null, c.city].filter(Boolean).join(', ');
  return html`
    <article class="lead-card" data-id="${c.id}">
      <header>
        ${scoreBadge(c.score, minScore)}
        <div class="grow">
          <div class="name-line"><a href="#" class="company-name" data-action="company" data-company="${c.id}">${c.name}</a>${closedBadge(c)}</div>
          <div class="sub-line">${place || '—'}${c.website ? html` · <a href="${c.website}" target="_blank" rel="noopener">${c.domain ?? 'website'} ↗</a>` : ''} · fit ${c.fitScore}</div>
        </div>
        ${emailSummary(c.leads)}
      </header>
      ${c.reason ? html`<p class="muted small li-reason">${REASONS[c.reason]}</p>` : ''}
      ${c.techStack.length ? html`<div class="chips">${c.techStack.slice(0, 8).map((t) => html`<span class="chip">${t}</span>`)}</div>` : ''}
      ${linkedinBlock(c.id, c.linkedin)}
    </article>`;
}

export async function render(root, params) {
  const filters = readFilters(params);
  const [cities, targeting] = await Promise.all([api.cities(), api.targeting()]);
  const option = (value, label, current) => html`<option value="${value}" ${String(current) === String(value) ? 'selected' : ''}>${label}</option>`;

  root.innerHTML = html`
    <div class="linkedin-page">
      <div class="page-header">
        <div>
          <h1>LinkedIn</h1>
          <p>For companies email can’t reach. Open the page or a person, connect, and paste the note. You send every message yourself: nothing on LinkedIn is automated.</p>
        </div>
        <div class="actions">
          <button class="btn" data-action="collect" title="Reads the websites of the companies matching the city and fit filters again, to pick up their LinkedIn page and people (companies scored before this existed have none yet). Runs in the background, about a second per company.">${icon('search')}Find LinkedIn links</button>
        </div>
      </div>
      <div class="tabs">
        <button class="tab ${filters.view === 'today' ? 'active' : ''}" data-view="today">Today</button>
        <button class="tab ${filters.view === 'all' ? 'active' : ''}" data-view="all">All companies</button>
      </div>
      <div class="li-today" id="li-today" hidden></div>
      <div class="toolbar filters" ${filters.view === 'today' ? 'hidden' : ''}>
        <input type="search" name="q" placeholder="Search company or domain" value="${filters.q}">
        <select name="city" title="City">${option('', 'All cities', filters.city)}${cities.map((c) => option(c.id, c.name, filters.city))}${outsideOption(targeting, filters.city)}</select>
        <label title="The score without the email rules: your kind of work on their site is 3, interns or freshers on the careers page 2, related work 1">Fit at least <input type="number" name="minFit" value="${filters.minFit}"></label>
        <select name="email" title="Email">
          ${option('any', 'With or without email', filters.email)}${option('without', 'No email found', filters.email)}${option('with', 'Has an email too', filters.email)}
        </select>
        <label><input type="checkbox" name="found" ${filters.found === 'true' ? 'checked' : ''}> Links LinkedIn on its site</label>
        <label><input type="checkbox" name="showContacted" ${filters.showContacted === 'true' ? 'checked' : ''}> Show contacted</label>
      </div>
      <div class="banner banner-error" id="note-banner" hidden></div>
      <div class="lead-list" id="li-list"><div class="card">${loading()}</div></div>
      <div class="pager card" id="li-pager"></div>
    </div>`.toString();

  const page = root.querySelector('.linkedin-page');
  const list = page.querySelector('#li-list');
  const pagerEl = page.querySelector('#li-pager');
  const noteBanner = page.querySelector('#note-banner');
  const todayEl = page.querySelector('#li-today');
  let requestId = 0;
  let today = null;

  const showToday = () => {
    todayEl.hidden = !today;
    if (today) todayEl.innerHTML = html`<strong>${today.done} of ${today.goal}</strong> today ${progressBar(today.done, today.goal)}<span class="muted small">${fmt.number(today.waiting)} companies can only be reached this way. A few a day keeps LinkedIn from limiting your invitations.</span>`.toString();
  };

  const load = async () => {
    const current = ++requestId;
    writeFilters(filters);
    try {
      const data = await api.linkedin(filters);
      if (current !== requestId) return;
      today = data.today;
      showToday();
      list.innerHTML = data.items.length
        ? html`${data.items.map((c) => card(c, data.minScore))}`.toString()
        : html`<div class="card">${
            today && today.done >= today.goal
              ? emptyState('check', 'Done for today', 'The next companies show up tomorrow. When someone answers, tick “Show contacted” under All companies and press “They replied”.')
              : today
                ? emptyState('check', 'Nobody to write to today', 'Every company that qualifies can be emailed, or you’re already in touch.')
                : emptyState('userPlus', 'No companies match', 'Lower “Fit at least”, or score more companies.')
          }</div>`.toString();
      pagerEl.innerHTML = pagerBar(data, ['company', 'companies']).toString();
      pagerEl.hidden = data.total <= data.pageSize;
      noteBanner.hidden = !data.noteError;
      noteBanner.textContent = data.noteError ? `templates/linkedin.md can't be used: ${data.noteError}` : '';
    } catch (error) {
      list.innerHTML = html`<div class="card">${emptyState('alert', "Couldn't load companies", error.message)}</div>`.toString();
    }
  };

  bindLinkedinBlocks(page, {
    onContacted: (block, contacted) => {
      if (today) {
        today.done += contacted ? 1 : -1;
        showToday();
        return; // the card stays, so "They replied" and Undo are at hand
      }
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
    const tab = event.target.closest('button[data-view]');
    if (tab) {
      filters.view = tab.dataset.view;
      filters.page = '1';
      page.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
      page.querySelector('.filters').hidden = filters.view === 'today';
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
