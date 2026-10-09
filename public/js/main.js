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
let runningJobId = null;
let pollTimer = null;

function renderWidget(job) {
  if (!job) {
    widget.innerHTML = html`<div class="muted small">No job running</div>`.toString();
    return;
  }
  const { done, total } = job.progress;
  widget.innerHTML = html`
    <a href="#/jobs" style="color:inherit">
      <div><strong>${job.label}</strong></div>
      ${progressBar(done, total)}
      <div>${total ? `${fmt.number(done)} / ${fmt.number(total)}` : 'Starting…'} · ${fmt.duration(job.startedAt)}</div>
    </a>`.toString();
}

async function poll() {
  try {
    const { current, history } = await api.jobs();
    renderWidget(current);
    if (current) {
      runningJobId = current.id;
      if (currentView === jobs) jobs.update(root, current);
    } else if (runningJobId) {
      const finished = history.find((job) => job.id === runningJobId);
      runningJobId = null;
      if (finished) {
        const ok = finished.status === 'done';
        toast(`${finished.label}: ${finished.status}${finished.error ? ` (${finished.error})` : ''}`, ok ? 'success' : 'error');
      }
      renderRoute(); // show the new data
    }
  } catch {
    widget.innerHTML = html`<div class="small" style="color:#fca5a5">Server not reachable</div>`.toString();
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, runningJobId ? 1500 : 6000);
}

window.addEventListener('job:started', () => poll());
window.addEventListener('hashchange', renderRoute);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeDrawer();
});
document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

renderRoute();
poll();
