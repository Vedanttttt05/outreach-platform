import { startedJob, startJob } from '../actions.js';
import { api } from '../api.js';
import { emptyState, fmt, html, icon, toast, withBusy } from '../ui.js';
import { showCompany } from './companies.js';

// Jobs for you at the companies you watch, and at the ones too big for a cold email.

const BOARDS = { greenhouse: 'Greenhouse', lever: 'Lever', 'lever-eu': 'Lever', ashby: 'Ashby' };
/** What the list shows, kept while the app is open. */
const show = { elsewhere: false, hidden: false };

const link = (url, text) => html`<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
const when = (o) => (o.postedAt ? `posted ${fmt.ago(o.postedAt)}` : `found ${fmt.ago(o.firstSeenAt)}`);

function openingRow(o, company = null) {
  const mark = (value, label, iconName, title) =>
    html`<button class="btn btn-sm btn-ghost" data-action="mark" data-opening="${o.id}" data-mark="${value}" title="${title}">${icon(iconName)}${label}</button>`;
  return html`<li class="opening">
    <div class="grow">
      <div class="name-line">${link(o.url, html`<span class="company-name">${o.title}</span>`)}${o.isNew ? html`<span class="badge badge-hiring" title="First seen ${fmt.ago(o.firstSeenAt)}">New</span>` : ''}</div>
      <div class="sub-line">${company ? html`${companyName(company)} · ` : ''}${[o.location, when(o)].filter(Boolean).join(' · ')}</div>
    </div>
    <div class="actions">
      ${o.appliedAt
        ? html`<span class="pill conf-high">${icon('check')}applied ${fmt.ago(o.appliedAt)}</span>${o.closed ? html`<span class="muted small">no longer listed</span>` : ''}${mark('', 'Undo', 'reply', 'You haven’t applied after all')}`
        : o.hidden
          ? mark('', 'Show again', 'eye', 'Back on the list')
          : html`<a class="btn btn-sm btn-primary" href="${o.url}" target="_blank" rel="noopener">${icon('briefcase')}Apply</a>${mark('applied', 'Mark applied', 'check', 'Note that you applied')}${mark('hidden', 'Not for me', 'x', 'Takes it off this list')}`}
    </div>
  </li>`;
}

const companyName = (c) => (c.companyId ? html`<a href="#" data-company="${c.companyId}">${c.name}</a>` : c.name);

/** The openings on the list now: open ones you haven't applied to or hidden, in your country or open to anyone. */
const listed = (company) => company.openings.filter((o) => !o.closed && !o.appliedAt && (show.elsewhere || o.place !== 'elsewhere') && (show.hidden || !o.hidden));

function addCard(roles) {
  return html`<section class="card pick-form">
    <div class="card-head"><div><h2>Watch a company</h2><p>Paste websites or job board links, one per line. Their boards are read every day for ${roles}.</p></div></div>
    <form id="watch-form" class="field" autocomplete="off">
      <textarea name="text" rows="3" spellcheck="false" aria-label="Websites or job board links" placeholder="acme.com&#10;https://jobs.lever.co/acme"></textarea>
      <small>Greenhouse, Lever and Ashby boards can be read. A company on another board stays on the list with a link to its careers page, for you to check.</small>
      <div><button class="btn btn-primary btn-sm">${icon('plus')}Watch</button></div>
    </form>
  </section>`;
}

function openingsCard(data) {
  const watched = data.companies.filter((c) => !c.big);
  const rows = watched
    .flatMap((company) => listed(company).map((opening) => ({ company, opening })))
    .sort((a, b) => new Date(b.opening.firstSeenAt) - new Date(a.opening.firstSeenAt));
  const all = data.companies.flatMap((c) => c.openings.filter((o) => !o.closed && !o.appliedAt));
  const elsewhere = all.filter((o) => o.place === 'elsewhere').length;
  const hidden = all.filter((o) => o.hidden).length;
  const toggle = (name, label, count) => (count ? html`<label><input type="checkbox" data-show="${name}" ${show[name] ? 'checked' : ''}> ${label} (${count})</label>` : '');
  return html`<section class="card">
    <div class="card-head"><div><h2>Openings for you</h2><p>At the companies you watch${data.country ? `, in ${data.country} or open to anyone` : ''}. Senior and lead roles are left out.</p></div>
      ${elsewhere || hidden ? html`<div class="toggles small">${toggle('elsewhere', 'Other countries', elsewhere)}${toggle('hidden', 'Hidden', hidden)}</div>` : ''}</div>
    ${rows.length
      ? html`<ul class="openings">${rows.map(({ company, opening }) => openingRow(opening, company))}</ul>`
      : watched.length
        ? emptyState('briefcase', 'Nothing open for you right now', 'The boards are read again tomorrow; new openings show up here.')
        : emptyState('eye', 'You haven’t added a company yet', 'Add a few you’d like to work at, and their openings show up here.')}
  </section>`;
}

function bigCard(data) {
  const big = data.companies.filter((c) => c.big);
  if (big.length === 0) return '';
  const open = big.map((company) => ({ company, openings: listed(company) })).filter(({ openings }) => openings.length > 0);
  const unread = big.filter((c) => !c.board);
  return html`<section class="card">
    <div class="card-head"><div><h2>Apply on their site</h2><p>Companies too big to answer a cold email. They never get one: these have an opening for you now.</p></div></div>
    ${open.length
      ? open.map(({ company, openings }) => html`<h3 class="opening-company">${company.name}</h3><ul class="openings">${openings.map((o) => openingRow(o))}</ul>`)
      : html`<p class="muted small">None of them has an opening for you right now.</p>`}
    ${unread.length ? html`<p class="muted small">Their boards can’t be checked automatically, so have a look yourself: ${unread.map((c, i) => html`${i ? ', ' : ''}${link(c.careersUrl, c.name)}`)}.</p>` : ''}
  </section>`;
}

function appliedCard(data) {
  const rows = data.companies.flatMap((company) => company.openings.filter((o) => o.appliedAt).map((opening) => ({ company, opening })));
  if (rows.length === 0) return '';
  rows.sort((a, b) => new Date(b.opening.appliedAt) - new Date(a.opening.appliedAt));
  return html`<section class="card"><div class="card-head"><div><h2>Applied</h2></div></div>
    <ul class="openings">${rows.map(({ company, opening }) => openingRow(opening, company))}</ul></section>`;
}

function watchedCard(data) {
  if (data.companies.length === 0) return '';
  const status = (c) =>
    c.problem
      ? html`<span class="warn-text">${c.problem}</span>`
      : !c.checkedAt
        ? html`<span class="muted">not checked yet</span>`
        : c.board
          ? html`${BOARDS[c.board]}<span class="muted"> · ${listed(c).length || 'none'} open for you</span>`
          : html`<span class="muted">can’t be checked automatically</span>`;
  return html`<section class="card flush">
    <div class="card-head"><div><h2>Companies on the list</h2><p>${fmt.number(data.companies.length)} in all${data.checkedAt ? `, last checked ${fmt.ago(data.checkedAt)}` : ''}.</p></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Company</th><th>Job board</th><th>Careers page</th><th></th></tr></thead>
      <tbody>${data.companies.map(
        (c) => html`<tr>
          <td><span class="company-name">${companyName(c)}</span>${c.big ? html` <span class="badge badge-plain" title="Too big for a cold email: it never gets one">Big</span>` : ''}</td>
          <td>${status(c)}</td>
          <td>${link(c.careersUrl, 'Open ↗')}</td>
          <td class="actions-cell"><div class="actions"><button class="btn btn-sm btn-ghost btn-danger" data-action="remove" data-id="${c.id}" data-name="${c.name}">Remove</button></div></td>
        </tr>`,
      )}</tbody>
    </table></div>
  </section>`;
}

export async function render(root) {
  const data = await api.openings();
  if (!data.available) {
    root.innerHTML = html`<div class="page-header"><div><h1>Openings</h1></div></div><div class="card">${emptyState('briefcase', 'Not for your field', 'Openings are read for software roles only, for now.')}</div>`.toString();
    return;
  }
  root.innerHTML = html`
    <div class="openings-page">
      <div class="page-header">
        <div><h1>Openings</h1><p>Jobs to apply for yourself: ${data.roles}. Nothing is sent from this page.</p></div>
        <div class="actions"><button class="btn" data-action="check" title="Reads every job board on the list now">${icon('refresh')}Check now</button></div>
      </div>
      ${addCard(data.roles)}
      ${openingsCard(data)}
      ${bigCard(data)}
      ${appliedCard(data)}
      ${watchedCard(data)}
    </div>`.toString();

  const page = root.querySelector('.openings-page');
  const redraw = async () => {
    await render(root);
    window.dispatchEvent(new CustomEvent('leads:changed'));
  };

  page.querySelector('#watch-form').onsubmit = (event) => {
    event.preventDefault();
    const { text } = event.target.elements;
    withBusy(event.submitter, async () => {
      const result = await api.watchCompanies(text.value);
      const said = [
        result.added.length ? `Watching ${result.added.join(', ')}` : '',
        result.known.length ? `already on the list: ${result.known.join(', ')}` : '',
        result.unread.length ? `not a link: ${result.unread.join(', ')}` : '',
      ].filter(Boolean).join('; ');
      toast(said || 'Nothing to add', result.added.length ? 'success' : 'info');
      if (result.job) startedJob(result.job);
      await redraw();
    });
  };

  page.onchange = (event) => {
    const { show: name } = event.target.dataset;
    if (!name) return;
    show[name] = event.target.checked;
    withBusy(null, redraw);
  };

  page.onclick = (event) => {
    const company = event.target.closest('a[data-company]');
    if (company) {
      event.preventDefault();
      withBusy(null, () => showCompany(company.dataset.company));
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, id, name, opening, mark } = button.dataset;
    withBusy(button, async () => {
      if (action === 'check') await startJob({ type: 'openings' });
      if (action === 'mark') {
        await api.markOpening(opening, mark || null);
        await redraw();
      }
      if (action === 'remove' && confirm(`Stop watching ${name}?`)) {
        await api.unwatchCompany(id);
        await redraw();
      }
    });
  };
}
