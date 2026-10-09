import { api } from './api.js';
import { closeDrawer, fmt, html, progressBar, toast } from './ui.js';
import * as cities from './views/cities.js';
import * as companies from './views/companies.js';
import * as jobs from './views/jobs.js';
import * as linkedin from './views/linkedin.js';
import * as outreach from './views/outreach.js';
import * as overview from './views/overview.js';
import * as review from './views/review.js';

const VIEWS = { '': overview, cities, companies, review, linkedin, outreach, jobs };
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
  try {
    await currentView.render(root, params);
  } catch (error) {
    root.innerHTML = html`<div class="card"><h2>Couldn't load this page</h2><p class="muted">${error.message}</p><p class="small">Is the database reachable? Check the terminal running <code>npm run ui</code>.</p></div>`.toString();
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
  } catch {
    // The poll below reports an unreachable server.
  }
}

function renderWidget(running, queued) {
  setCount('jobs', running.length + queued.length);
  if (running.length === 0 && queued.length === 0) {
    widget.innerHTML = html`<div class="muted small">No job running</div>`.toString();
    return;
  }
  widget.innerHTML = html`
    <a href="#/jobs" class="job-widget-link">
      ${running.slice(0, 3).map((job) => {
        const { done, total } = job.progress;
        return html`<div class="job-widget-item">
          <div class="job-widget-label">${job.label}</div>
          ${progressBar(done, total)}
          <div>${total ? `${fmt.number(done)} / ${fmt.number(total)}` : 'Starting…'} · ${fmt.duration(job.startedAt)}</div>
        </div>`;
      })}
      ${running.length > 3 ? html`<div>+${running.length - 3} more running</div>` : ''}
      ${queued.length ? html`<div class="job-widget-queue">${queued.length} queued · next: ${queued[0].label}</div>` : ''}
    </a>`.toString();
}

/** Re-rendering the page would throw away what the user is typing. */
const isEditing = () => {
  const element = document.activeElement;
  return Boolean(element && root.contains(element) && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName));
};

async function poll() {
  try {
    const { running, queued, history } = await api.jobs();
    renderWidget(running, queued);
    const nowActive = new Set([...running, ...queued].map((job) => job.id));
    let finishedAny = false;
    for (const id of activeIds) {
      if (nowActive.has(id)) continue;
      const finished = history.find((job) => job.id === id);
      if (!finished) continue;
      finishedAny = true;
      const ok = finished.status === 'done';
      toast(`${finished.label}: ${finished.status}${finished.error ? ` (${finished.error})` : ''}`, ok ? 'success' : 'error');
    }
    activeIds = nowActive;
    if (finishedAny) refreshNavCounts();
    if (currentView === jobs) jobs.update(root, { running, queued });
    else if (finishedAny && !isEditing()) renderRoute(); // show the new data
  } catch {
    widget.innerHTML = html`<div class="small" style="color:#fca5a5">Server not reachable</div>`.toString();
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, activeIds.size ? 1500 : 6000);
}

window.addEventListener('job:started', () => poll());
window.addEventListener('hashchange', renderRoute);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer();
});
document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

// ─── Theme ───────────────────────────────────────────────────────────────────

const themeToggle = document.getElementById('theme-toggle');
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (document.documentElement.dataset.theme ?? (systemDark.matches ? 'dark' : 'light')) === 'dark';

function showTheme() {
  themeToggle.querySelector('span').textContent = isDark() ? 'Light theme' : 'Dark theme';
}

themeToggle.addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('theme', next);
  } catch {
    // Private window: the choice lasts until the page closes.
  }
  showTheme();
});
systemDark.addEventListener('change', showTheme);
showTheme();

renderRoute();
poll();
refreshNavCounts();
setInterval(refreshNavCounts, 30_000);
window.addEventListener('leads:changed', refreshNavCounts);
