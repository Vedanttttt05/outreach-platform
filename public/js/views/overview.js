import { discoverCity, scoreCity, startJob } from '../actions.js';
import { api } from '../api.js';
import { fmt, html, withBusy } from '../ui.js';

const SOURCE_HINTS = {
  overpass: 'OpenStreetMap, no key needed',
  overture: 'Overture Maps open data, no key needed',
  geoapify: 'GEOAPIFY_API_KEY',
  foursquare: 'FOURSQUARE_API_KEY (service key)',
  github: 'GITHUB_TOKEN',
  mca: 'data.gov.in CSV via the CLI',
};

function histogram(distribution, minScore) {
  if (distribution.length === 0) return html`<p class="muted">Score some companies to see how they spread out.</p>`;
  const max = Math.max(...distribution.map((d) => d.count));
  return html`
    <div class="histogram">
      ${distribution.map((d) => {
        const color = d.score >= minScore ? 'var(--good)' : d.score > 0 ? '#e0b44c' : '#ef8a8a';
        return html`<div class="col" title="${d.count} companies scored ${d.score}">
          <span>${fmt.number(d.count)}</span>
          <div style="height:${Math.max(2, Math.round((d.count / max) * 100))}%;background:${color}"></div>
          <strong>${d.score}</strong>
        </div>`;
      })}
    </div>
    <p class="muted small">Companies scoring ${minScore} or more qualify (MIN_SCORE in .env). Green bars qualify.</p>`;
}

export async function render(root) {
  const data = await api.overview();
  const { totals, config } = data;
  const pending = totals.companies - totals.enriched;

  root.innerHTML = html`
    <div class="page-header">
      <div>
        <h1>Overview</h1>
        <p class="muted">Find small software companies, score how well they fit a backend internship, then reach out.</p>
      </div>
    </div>

    <div class="stats">
      <div class="stat"><div class="value">${totals.activeCities}<span class="muted small"> / ${totals.cities}</span></div><div class="label">Active cities</div></div>
      <div class="stat"><div class="value">${fmt.number(totals.companies)}</div><div class="label">Companies found</div></div>
      <div class="stat"><div class="value">${fmt.number(totals.enriched)}</div><div class="label">Scored</div></div>
      <div class="stat"><div class="value">${fmt.number(totals.qualified)}</div><div class="label">Qualified (score ≥ ${config.minScore})</div></div>
      ${totals.productCompanies === undefined ? "" : html`<div class="stat"><div class="value">${fmt.number(totals.productCompanies)}</div><div class="label">Product companies that qualify</div></div>`}
      <div class="stat"><div class="value">${fmt.number(totals.leads)}</div><div class="label">Contacts to email</div></div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h2>Pipeline</h2>
        <div class="steps">
          <div class="step">
            <div><div class="title">1. Cities</div><div class="muted small">${totals.cities === 0 ? 'Add the cities you would work in.' : `${totals.activeCities} active of ${totals.cities}.`}</div></div>
            <a class="btn" href="#/cities">${totals.cities === 0 ? 'Add a city' : 'Manage'}</a>
          </div>
          <div class="step">
            <div><div class="title">2. Discover companies</div><div class="muted small">Search map and business listings, and YC's startup directory for product companies, in every active city. New companies are scored next.</div></div>
            <div class="actions">
              <button class="btn" data-action="discover-yc" ${totals.activeCities === 0 ? 'disabled' : ''} title="Only YC startups (product companies): takes seconds">Add YC startups</button>
              <button class="btn" data-action="discover-all" ${totals.activeCities === 0 ? 'disabled' : ''}>Discover all</button>
            </div>
          </div>
          <div class="step">
            <div><div class="title">3. Score companies</div><div class="muted small">${pending > 0 ? `${fmt.number(pending)} not scored yet. 24 sites are read at a time, at most one page a second per site; the AI check and opening lines follow as their own jobs.` : 'Everything found so far is scored.'}</div></div>
            <div class="actions">
              ${totals.unreachable ? html`<button class="btn" data-action="retry-unreachable" title="Read again the sites whose homepage timed out or refused the connection">Retry ${fmt.number(totals.unreachable)} unreachable</button>` : ''}
              <button class="btn" data-action="score-sample" ${pending === 0 ? 'disabled' : ''}>Score 100</button>
              <button class="btn btn-primary" data-action="score-all" ${pending === 0 ? 'disabled' : ''}>Score all</button>
            </div>
          </div>
          <div class="step">
            <div><div class="title">4. Review</div><div class="muted small">${data.review.toReview > 0
              ? `${fmt.number(data.review.toReview)} emails to review${data.review.withoutLine > 0 ? `, ${fmt.number(data.review.withoutLine)} still without an opening line` : ''}. ${fmt.number(data.review.ready)} approved.`
              : `${fmt.number(data.review.ready)} approved; nothing waiting for review.`}</div></div>
            <a class="btn ${data.review.toReview > 0 ? 'btn-primary' : ''}" href="#/review">Review</a>
          </div>
          <div class="step">
            <div><div class="title">5. Send and follow up</div><div class="muted small">${fmt.number(data.review.ready)} approved. Emails go out one at a time within the daily limit; a reply or bounce stops the follow-ups.${config.dryRun ? ' DRY_RUN is on, so nothing is sent yet.' : ''}</div></div>
            <a class="btn ${data.review.ready > 0 ? 'btn-primary' : ''}" href="#/outreach">Outreach</a>
          </div>
          <div class="step">
            <div><div class="title">6. LinkedIn</div><div class="muted small">For companies without a good email, or as a second channel: their page, people from their site, and HR/founder searches.</div></div>
            <a class="btn" href="#/linkedin">LinkedIn</a>
          </div>
        </div>
      </div>

      <div class="card">
        <h2>Score distribution</h2>
        ${histogram(data.scoreDistribution, config.minScore)}
        <div class="actions" style="margin-top:12px">
          <button class="btn btn-sm" data-action="recalculate" title="After editing SCORE_POINTS or MIN_SCORE: applies them to every scored company in seconds, without reading sites again">Recalculate scores</button>
          <button class="btn btn-sm" data-action="fitcheck" ${config.ollama.problem ? 'disabled' : ''}
            title="${config.ollama.problem ?? `${config.ollama.model} reads each company near or above MIN_SCORE: training institutes, hardware shops and agencies lose 4 points, real software companies gain 1`}">AI check</button>
        </div>
        ${config.ollama.problem ? html`<p class="muted small">AI check needs Ollama. ${config.ollama.problem}.</p>` : ''}
      </div>
    </div>

    <div class="card flush">
      <div class="table-wrap">
        <table>
          <thead><tr><th>City</th><th class="num">Companies</th><th class="num">Scored</th><th class="num">Qualified</th><th class="num">Contacts</th><th>Last discovered</th><th></th></tr></thead>
          <tbody>
            ${data.cities.length === 0
              ? html`<tr><td colspan="7" class="empty">No cities yet. <a href="#/cities">Add your first city</a>.</td></tr>`
              : data.cities.map(
                  (c) => html`<tr>
                    <td><a href="#/companies?city=${c.id}"><strong>${c.name}</strong></a> ${c.active ? '' : html`<span class="pill">disabled</span>`}<div class="muted small">${c.state ?? ''}</div></td>
                    <td class="num">${fmt.number(c.companies)}</td>
                    <td class="num">${fmt.number(c.enriched)}</td>
                    <td class="num">${fmt.number(c.qualified)}</td>
                    <td class="num">${fmt.number(c.leads)}</td>
                    <td>${fmt.ago(c.lastDiscoveredAt)}</td>
                    <td><div class="actions">
                      <button class="btn btn-sm" data-action="discover" data-city="${c.name}" ${c.active ? '' : 'disabled'}>Discover</button>
                      <button class="btn btn-sm" data-action="score" data-city="${c.name}" ${c.companies - c.enriched > 0 ? '' : 'disabled'}>Score</button>
                    </div></td>
                  </tr>`,
                )}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>Sources</h2>
      <div class="grid grid-2">
        <div>
          ${Object.entries(config.sources).map(
            ([name, on]) => html`<div><span class="dot ${on === true ? 'on' : ''}"></span><strong>${name}</strong> <span class="muted small">— ${on === true ? SOURCE_HINTS[name] : `needs ${SOURCE_HINTS[name]}`}</span></div>`,
          )}
        </div>
        <div>
          <div><span class="dot ${config.hunter.enabled ? 'on' : ''}"></span><strong>Hunter</strong> <span class="muted small">— ${config.hunter.enabled ? `${config.hunter.used} of ${config.hunter.limit} searches used this month (only for strong companies without a named contact)` : 'needs HUNTER_API_KEY'}</span></div>
          <div class="muted small" style="margin-top:8px">Keys live in <code>.env</code>; restart the UI after changing them.</div>
        </div>
      </div>
    </div>`.toString();

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, city } = button.dataset;
    withBusy(button, async () => {
      if (action === 'discover-all') await startJob({ type: 'discover' });
      if (action === 'discover-yc') await startJob({ type: 'discover', source: 'yc' });
      if (action === 'retry-unreachable') await startJob({ type: 'enrich', retryUnreachable: true });
      if (action === 'score-all') await startJob({ type: 'enrich' });
      if (action === 'score-sample') await startJob({ type: 'enrich', limit: 100 });
      if (action === 'discover') await discoverCity(city);
      if (action === 'score') await scoreCity(city);
      if (action === 'recalculate') await startJob({ type: 'recalculate' });
      if (action === 'fitcheck') await startJob({ type: 'fitcheck' });
    });
  };
}
