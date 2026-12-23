import { api } from './api.js';
import { closeDrawer, drawerOpen, emptyState, fmt, html, icon, progressBar, toast } from './ui.js';
import * as cities from './views/cities.js';
import * as companies from './views/companies.js';
import * as jobs from './views/jobs.js';
import * as linkedin from './views/linkedin.js';
import * as openings from './views/openings.js';
import * as outreach from './views/outreach.js';
import * as overview from './views/overview.js';
import * as review from './views/review.js';
import * as setup from './views/setup.js';

const VIEWS = { '': overview, cities, companies, openings, review, linkedin, outreach, jobs, setup };
const root = document.getElementById('view');
let currentView = overview;

function parseHash() {
  const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: path.split('/')[0], params: new URLSearchParams(query) };
}

async function renderRoute() {
  const { name, params } = parseHash();
  currentView = VIEWS[name] ?? overview;
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.classList.toggle('active', link.dataset.nav === (name || 'overview'));
  });
  closeDrawer();
  // Views that attach handlers to the shared container must not keep firing on the next page.
  root.onclick = null;
  root.oninput = null;
  root.onchange = null;
  try {
    await currentView.render(root, params);
  } catch (error) {
    root.innerHTML = html`<div class="card">${emptyState('alert', "Couldn't load this page", html`${error.message}<br>Is the database reachable? Check the terminal running <code>npm run ui</code>.`)}</div>`.toString();
  }
}

// ─── Background job tracking ─────────────────────────────────────────────────

const widget = document.getElementById('job-widget');
/** Jobs running or queued at the last poll, to notice when one finishes. */
let activeIds = new Set();
let pollTimer = null;

/** A number on a nav item (hidden at zero). */
function setCount(name, value) {
  const badge = document.querySelector(`[data-count="${name}"]`);
  if (!badge) return;
  badge.hidden = !value;
  badge.textContent = value > 999 ? `${Math.floor(value / 1000)}k` : String(value ?? '');
}

/** Contacts waiting for review and replies, for the nav (a few cheap counts). */
async function refreshNavCounts() {
  try {
    const counts = await api.navCounts();
    setCount('review', counts.review);
    setCount('replied', counts.replied);
    setCount('openings', counts.openings);
    // Null: your field doesn't look for openings.
    document.querySelector('[data-nav="openings"]').hidden = counts.openings === null || counts.openings === undefined;
  } catch {
    // The poll below reports an unreachable server.
  }
}

function renderWidget(running, queued, interrupted = []) {
  setCount('jobs', running.length + queued.length);
  if (running.length === 0 && queued.length === 0) {
    widget.innerHTML = interrupted.length
      ? html`<a href="#/jobs" class="job-widget-link" title="Resume or dismiss them on the Jobs page">
          <div class="job-widget-head">${icon('refresh')}${interrupted.length} stopped by the restart</div>
          <div class="job-widget-queue">Resume them on the Jobs page</div>
        </a>`.toString()
      : html`<div class="job-widget-idle"><span class="live-dot"></span>No jobs running</div>`.toString();
    return;
  }
  widget.innerHTML = html`
    <a href="#/jobs" class="job-widget-link" title="Open Jobs">
      <div class="job-widget-head"><span class="live-dot ${running.length ? 'on' : ''}"></span>${running.length ? `${running.length} running` : 'Waiting to start'}</div>
      ${running.slice(0, 3).map((job) => {
        const { done, total } = job.progress;
        return html`<div class="job-widget-item">
          <div class="job-widget-label" title="${job.label}">${job.label}</div>
          ${progressBar(done, total, 'live')}
          <div class="job-widget-meta"><span>${total ? `${fmt.number(done)} / ${fmt.number(total)}` : 'Starting…'}</span><span>${fmt.duration(job.startedAt)}</span></div>
        </div>`;
      })}
      ${running.length > 3 ? html`<div>+${running.length - 3} more running</div>` : ''}
      ${queued.length ? html`<div class="job-widget-queue" title="Next: ${queued[0].label}">${queued.length} queued · next: ${queued[0].label}</div>` : ''}
    </a>`.toString();
}

/** A job finished while the page couldn't be redrawn (a drawer open, a field being typed in). */
let stale = false;

/** Redraws the page with what a finished job changed, unless that would close an open drawer or throw away
 * what is being typed: then it waits until the drawer closes. */
function showNewData() {
  if (drawerOpen() || isEditing() || currentView.hasUnsaved?.()) {
    stale = true;
    return;
  }
  stale = false;
  renderRoute();
}

window.addEventListener('drawer:closed', () => {
  if (stale) showNewData();
});

/** Re-rendering the page would throw away what the user is typing. */
const isEditing = () => {
  const element = document.activeElement;
  return Boolean(element && root.contains(element) && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
};

async function poll() {
  try {
    const { running, queued, history, interrupted } = await api.jobs();
    renderWidget(running, queued, interrupted);
    const nowActive = new Set([...running, ...queued].map((job) => job.id));
    let finishedAny = false;
    for (const id of activeIds) {
      if (nowActive.has(id)) continue;
      const finished = history.find((job) => job.id === id);
      if (!finished) continue;
      finishedAny = true;
      const ok = finished.status === 'done';
      // A job that ended early says why (Ollama stayed away, the daily limit was reached...).
      const note = finished.result?.stoppedBecause;
      toast(`${finished.label}: ${finished.status}${finished.error ? ` (${finished.error})` : ''}${note ? `. ${note}` : ''}`, ok ? (note ? 'info' : 'success') : 'error');
    }
    activeIds = nowActive;
    if (finishedAny) refreshNavCounts();
    if (currentView === jobs) jobs.update(root, { running, queued, interrupted });
    else if (finishedAny) showNewData();
  } catch {
    widget.innerHTML = html`<div class="job-widget-error">${icon('alert')}Server not reachable</div>`.toString();
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, activeIds.size ? 1500 : 6000);
}

window.addEventListener('job:started', () => poll());
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  renderRoute();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer();
});
document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

// ─── Theme ───────────────────────────────────────────────────────────────────

// System (follow Windows), light or dark; the choice is kept in this browser.
const themeSwitch = document.getElementById('theme-switch');

function showTheme() {
  const current = document.documentElement.dataset.theme ?? 'system';
  for (const button of themeSwitch.querySelectorAll('[data-theme-choice]')) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === current));
  }
}

themeSwitch.addEventListener('click', (event) => {
  const button = event.target.closest('[data-theme-choice]');
  if (!button) return;
  const choice = button.dataset.themeChoice;
  if (choice === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  try {
    if (choice === 'system') localStorage.removeItem('theme');
    else localStorage.setItem('theme', choice);
  } catch {
    // Private window: the choice lasts until the page closes.
  }
  showTheme();
});
showTheme();

/** Draws the first page: Setup on a new install. Decided before drawing, so a slow Overview can't land on top of it. */
async function start() {
  if (!parseHash().name) {
    const { saved } = await api.profile().catch(() => ({ saved: true }));
    if (!saved && !parseHash().name) {
      location.hash = '#/setup'; // draws it
      return;
    }
  }
  renderRoute();
}

start();
poll();
refreshNavCounts();
setInterval(refreshNavCounts, 30_000);
window.addEventListener('leads:changed', refreshNavCounts);
