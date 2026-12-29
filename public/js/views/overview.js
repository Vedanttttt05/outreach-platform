import { discoverCity, scoreCity, startJob } from '../actions.js';
import { api } from '../api.js';
import { autopilotSwitch, emptyState, fmt, html, icon, progressBar, statusPill, toast, withBusy } from '../ui.js';

const SOURCES = [
  ['overture', 'Overture Maps', 'Open map data, no key needed'],
  ['overpass', 'OpenStreetMap', 'Overpass API, no key needed'],
  ['yc', 'YC startups', 'Open yc-oss directory of product companies'],
  ['wikidata', 'Wikidata', 'Tech companies in the open knowledge base, no key needed'],
  ['hn', 'HN “Who is hiring”', 'Companies hiring, from the monthly Hacker News threads'],
  ['geoapify', 'Geoapify', 'GEOAPIFY_API_KEY'],
  ['foursquare', 'Foursquare', 'FOURSQUARE_API_KEY (service key)'],
  ['github', 'GitHub', 'GITHUB_TOKEN: a free token with no permissions, from github.com/settings/personal-access-tokens'],
  ['list', 'Your own lists', 'A CSV you import: the DPIIT startup list, a directory'],
  ['mca', 'MCA register', 'data.gov.in CSV'],
];
const SENT_STATUSES = ['SENT', 'FOLLOWUP_1', 'FOLLOWUP_2', 'REPLIED', 'BOUNCED', 'UNSUBSCRIBED'];
/** Scores at or below this share the chart's first column (there are only a few of each). */
const CHART_FLOOR = -3;

function funnel(data, sent) {
  const { totals, review } = data;
  const pending = totals.companies - totals.enriched;
  const replied = data.leadsByStatus.REPLIED ?? 0;
  const step = (href, iconName, tone, label, value, sub, cls = '') =>
    html`<a class="funnel-step ${cls}" href="${href}">
      <div class="label"><span class="label-icon ${tone}">${icon(iconName)}</span>${label}</div>
      <div class="value">${value}</div>
      <div class="sub">${sub}</div>
    </a>`;
  return html`<div class="funnel">
    ${step('#/companies', 'building', '', 'Companies found', fmt.number(totals.companies), `in ${totals.activeCities} active ${totals.activeCities === 1 ? 'city' : 'cities'}`)}
    ${step('#/companies?status=scored', 'target', '', 'Scored', fmt.number(totals.enriched), pending > 0 ? `${fmt.number(pending)} still to score` : 'everything found so far')}
    ${step(
      '#/companies?status=qualified',
      'check',
      'tone-good',
      `Qualify (score ≥ ${data.config.minScore})`,
      fmt.number(totals.qualified),
      !data.config.field.products ? fmt.percent(totals.qualified, totals.enriched) + ' of scored' : html`<span class="accent">${fmt.number(totals.productCompanies)}</span> product companies`,
    )}
    ${step(
      '#/review',
      'mail',
      'tone-accent',
      'Companies to email',
      fmt.number(review.toReview),
      review.withoutLine > 0
        ? `${fmt.number(review.withoutLine)} need an opening line`
        : review.ruleBased > 0
          ? `${fmt.number(review.ruleBased)} with rule-based lines`
          : 'all have opening lines',
      review.toReview > 0 ? 'highlight' : '',
    )}
    ${step('#/review?view=ready', 'checkSquare', '', 'Approved', fmt.number(review.readyCompanies), data.config.dryRun ? 'dry run: nothing is sent' : review.held ? `${fmt.number(review.held)} on hold` : 'ready to send')}
    ${step(
      '#/outreach',
      'send',
      '',
      'Sent',
      fmt.number(sent),
      html`${replied ? html`<span class="good">${fmt.number(replied)}</span> replied` : 'no replies yet'}${totals.applied ? html` · <a href="#/companies?kind=applied">${fmt.number(totals.applied)} applied</a>` : ''}`,
    )}
  </div>`;
}

/** "Mon 19 Oct, 10:07" style times come from the server; these are relative ones. */
const until = (iso) => {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (minutes <= 1) return 'now';
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 36 * 60) return `in ${Math.round(minutes / 60)} h`;
  return `in ${Math.round(minutes / 1440)} days`;
};

/** What happens on its own today, and the few things that need you. */
function today(data, pilot) {
  const { review } = data;
  const { conversations: talks, linkedin } = data;
  const plural = (n, one, many) => `${fmt.number(n)} ${n === 1 ? one : many}`;
  const item = (iconName, tone, title, text, action = '') =>
    html`<li><span class="label-icon ${tone}">${icon(iconName)}</span><div class="grow"><div class="today-title">${title}</div><div class="muted small">${text}</div></div>${action}</li>`;
  const send = pilot?.send;
  const waiting = send ? send.readyToSend + send.followupsDue : 0;
  const days = send && send.dailyLimit ? Math.ceil(send.readyToSend / send.dailyLimit) : 0;
  const sendItem = !pilot
    ? ''
    : send.problem
      ? item('alert', 'tone-warn', 'Emails don’t go out on their own', send.problem, html`<a class="btn btn-sm" href="#/outreach">Outreach</a>`)
      : waiting === 0
        ? item('send', 'tone-warn', 'Nothing to send yet', 'Approve emails on the Review page: the autopilot sends them on the next sending day, best first.')
        : item(
            'send',
            'tone-accent',
            html`Next emails ${send.nextLabel} <span class="muted small">(${until(send.nextAt)})</span>`,
            `Up to ${send.dailyLimit} first emails${send.picksWaiting ? ` (plus ${send.picksDailyLimit} to companies you added)` : ''} and ${send.followupsDailyLimit} follow-ups that day: ${fmt.number(send.followupsDue)} follow-ups due and ${fmt.number(send.readyToSend)} approved${days > 1 ? `, about ${days} sending days’ worth` : ''}. ${send.note ?? ''}`,
          );
  return html`
    <div class="card today">
      <div class="card-head">
        <div><h2>Today</h2><p>${pilot?.enabled ? 'The autopilot sends, follows up, checks the inbox and finds companies while this UI runs. Your part is below.' : 'The autopilot is off: switch it on to send and follow up without clicking.'}</p></div>
        ${pilot ? autopilotSwitch(pilot.enabled) : ''}
      </div>
      <ul class="today-list">
        ${talks.yourTurn
          ? item(
              'reply',
              talks.overdue ? 'tone-bad' : 'tone-good',
              `${plural(talks.yourTurn, 'reply', 'replies')} to answer`,
              talks.overdue ? `${plural(talks.overdue, 'has', 'have')} waited more than two days.` : 'Answer from Gmail: the next inbox check notices.',
              html`<a class="btn btn-sm ${talks.overdue ? 'btn-primary' : ''}" href="#/outreach?view=replied">Answer</a>`,
            )
          : ''}
        ${data.emailsNeedYou
          ? item('alert', 'tone-warn', `${plural(data.emailsNeedYou, 'email needs', 'emails need')} you`, 'It didn’t go out, or nobody knows whether it did. Nobody else at that company gets one until you decide.', html`<a class="btn btn-sm" href="#/outreach">Decide</a>`)
          : ''}
        ${talks.due ? item('clock', 'tone-warn', `${plural(talks.due, 'date', 'dates')} today or passed`, 'A call, interview or deadline you noted.', html`<a class="btn btn-sm" href="#/outreach?view=replied">See</a>`) : ''}
        ${item(
          'checkSquare',
          review.toReview ? 'tone-accent' : '',
          review.toReview ? `${fmt.number(review.toReview)} companies to review` : 'Nothing waiting for review',
          review.toReview
            ? `${fmt.number(review.sendable)} can be emailed now and come first. Approve the ones you like; only approved emails go out.`
            : 'New companies are found every week and land here once scored.',
          review.toReview ? html`<a class="btn btn-sm ${review.toReview ? 'btn-primary' : ''}" href="#/review">Review</a>` : '',
        )}
        ${sendItem}
        ${data.openings
          ? item('briefcase', 'tone-good', `${plural(data.openings, 'new opening', 'new openings')} for you`, 'At companies you watch and ones too big for a cold email. You apply on their site.', html`<a class="btn btn-sm" href="#/openings">See</a>`)
          : ''}
        ${linkedin.left
          ? item('userPlus', '', `${plural(linkedin.left, 'company', 'companies')} to write to on LinkedIn today`, 'Email can’t reach them. Each has a note ready to copy.', html`<a class="btn btn-sm" href="#/linkedin">LinkedIn</a>`)
          : ''}
        ${pilot?.enabled
          ? item(
              'inbox',
              '',
              'Inbox',
              pilot.inbox.mailReady === false
                ? 'Gmail isn’t connected, so replies can’t be read. Do it on the Setup page.'
                : `${pilot.inbox.lastAt ? `Looked ${fmt.ago(pilot.inbox.lastAt)}` : 'Not looked at yet'}; every ${pilot.inbox.everyHours} hours from 08:00 to 23:00 while anyone may reply (${fmt.number(pilot.inbox.awaitingReply)} now).`,
            )
          : ''}
        ${pilot?.enabled
          ? item(
              'globe',
              '',
              'New companies',
              `${pilot.refresh.lastAt ? `Last looked ${fmt.ago(pilot.refresh.lastAt)}` : 'First look starts shortly'}; every week, in all your active cities${data.config.field.products ? ' (product startups included)' : ''}. Scoring, AI checks and opening lines follow on their own.`,
            )
          : ''}
      </ul>
    </div>`;
}

function pipeline(data, sent) {
  const mapsOff = Object.values(data.config.sources).includes('maps off');
  const { totals, review, config } = data;
  const pending = totals.companies - totals.enriched;
  const none = totals.activeCities === 0;
  const active = data.cities.filter((c) => c.active).map((c) => c.name);
  const steps = [
    {
      title: 'Cities',
      desc:
        totals.cities === 0
          ? 'Add the cities you would work in.'
          : `${totals.activeCities} of ${totals.cities} active: ${active.slice(0, 3).join(', ')}${active.length > 3 ? ` and ${active.length - 3} more` : ''}.`,
      done: totals.activeCities > 0,
      actions: html`<a class="btn btn-sm ${totals.cities === 0 ? 'btn-primary' : ''}" href="#/cities">${totals.cities === 0 ? 'Add a city' : 'Manage'}</a>`,
    },
    {
      title: 'Discover companies',
      desc: `${mapsOff ? 'YC startups, Hacker News hiring posts and Wikidata' : `Map and business listings${data.config.sources.yc ? ', YC startups, Wikidata and Hacker News hiring posts' : ''}`} in every active city${data.outside?.country ? `, plus companies hiring remotely in ${data.outside.country}` : ''}; new companies are scored next. You can also import a list of companies (CSV).`,
      done: totals.companies > 0,
      actions: html`
        <button class="btn btn-sm" data-action="import-list" ${none ? 'disabled' : ''} title="A CSV with company name, website and city columns: the DPIIT (Startup India) list from dataful.in, an accelerator's portfolio...">${icon('plus')}Import a list</button>
        ${data.config.sources.yc ? html`<button class="btn btn-sm" data-action="discover-yc" ${none ? 'disabled' : ''} title="Only YC startups (product companies): takes seconds">Add YC startups</button>` : ''}
        <button class="btn btn-sm" data-action="discover-all" ${none ? 'disabled' : ''}>Discover all</button>
        <input type="file" accept=".csv,text/csv" name="list-file" hidden>`,
    },
    {
      title: 'Score companies',
      desc:
        (pending > 0 ? `${fmt.number(pending)} not scored yet.` : `All ${fmt.number(totals.companies)} scored.`) +
        (totals.unreachable ? ` ${fmt.number(totals.unreachable)} sites didn't load.` : ''),
      tip: '24 sites are read at a time, at most one page a second per site; the AI check and opening lines follow as their own jobs.',
      done: totals.companies > 0 && pending === 0,
      actions: html`
        ${totals.enriched ? html`<button class="btn btn-sm" data-action="reread" title="Reads every site read before again, for what newer rules look for (pricing pages, sign-up, docs: product companies). About an hour for 10,000 sites; no Hunter lookups.">${icon('refresh')}Re-read every site</button>` : ''}
        ${totals.unreachable ? html`<button class="btn btn-sm" data-action="retry-unreachable" title="Read again the sites whose homepage timed out or refused the connection">${icon('refresh')}Retry ${fmt.number(totals.unreachable)}</button>` : ''}
        <button class="btn btn-sm" data-action="score-sample" ${pending === 0 ? 'disabled' : ''}>Score 100</button>
        <button class="btn btn-sm ${pending > 0 ? 'btn-primary' : ''}" data-action="score-all" ${pending === 0 ? 'disabled' : ''}>Score all</button>`,
    },
    {
      title: 'Review emails',
      desc:
        review.toReview > 0
          ? `${fmt.number(review.toReview)} waiting${review.withoutLine > 0 ? `, ${fmt.number(review.withoutLine)} without an opening line` : ''}${review.ruleBased > 0 ? `, ${fmt.number(review.ruleBased)} with rule-based lines` : ''}. ${fmt.number(review.ready)} approved.`
          : `${fmt.number(review.ready)} approved; nothing waiting.`,
      done: review.toReview === 0 && review.ready + sent > 0,
      actions: html`<a class="btn btn-sm ${review.toReview > 0 ? 'btn-primary' : ''}" href="#/review">Review</a>`,
    },
    {
      title: 'Send and follow up',
      desc: `${fmt.number(review.ready)} approved. One at a time, at most ${config.dailyLimit} new companies a day; a reply or bounce stops the follow-ups.${config.dryRun ? ' Dry run is on, so nothing is sent yet.' : ''}`,
      done: sent > 0 && review.ready === 0,
      actions: html`<a class="btn btn-sm ${review.ready > 0 ? 'btn-primary' : ''}" href="#/outreach">Outreach</a>`,
    },
    {
      title: 'LinkedIn',
      desc: 'A second channel: their company page, people from their site, and HR or founder searches.',
      optional: true,
      actions: html`<a class="btn btn-sm" href="#/linkedin">LinkedIn</a>`,
    },
  ];
  const current = steps.findIndex((s) => !s.optional && !s.done);
  return html`
    <div class="card">
      <div class="card-head"><div><h2>Pipeline</h2><p>Each step feeds the next; jobs chain on their own.</p></div></div>
      <div class="steps">
        ${steps.map(
          (s, i) => html`<div class="step ${s.done ? 'done' : ''} ${i === current ? 'current' : ''}">
            <span class="step-marker">${s.done ? icon('check') : i + 1}</span>
            <div class="step-body" ${s.tip ? html`title="${s.tip}"` : ''}><div class="title">${s.title}</div><div class="desc">${s.desc}</div></div>
            <div class="actions">${s.actions}</div>
          </div>`,
        )}
      </div>
    </div>`;
}

function chart(distribution, minScore) {
  if (distribution.length === 0) return emptyState('chart', 'No scores yet', 'Score some companies to see how they spread out.');
  const counts = new Map();
  for (const d of distribution) {
    const score = Math.max(CHART_FLOOR, d.score);
    counts.set(score, (counts.get(score) ?? 0) + d.count);
  }
  const low = Math.min(...counts.keys());
  const high = Math.max(...counts.keys(), minScore);
  const cols = [];
  for (let score = low; score <= high; score++) cols.push({ score, count: counts.get(score) ?? 0 });
  const max = Math.max(...cols.map((c) => c.count));
  const floored = distribution.some((d) => d.score < CHART_FLOOR);
  const label = (score) => (floored && score === CHART_FLOOR ? `≤${score}` : String(score));
  const total = (test) => distribution.filter((d) => test(d.score)).reduce((sum, d) => sum + d.count, 0);
  const level = (score) => (score >= minScore ? 'good' : score > 0 ? 'mid' : '');
  return html`
    <div class="chart">
      ${cols.map(
        (c) => html`<div class="chart-col ${c.score === minScore ? 'threshold' : ''}" data-label="qualifies" title="${fmt.number(c.count)} companies scored ${label(c.score)}">
          ${c.count ? html`<span class="count">${fmt.compact(c.count)}</span>` : ''}
          <div class="chart-fill ${level(c.score)}" style="height:${c.count ? Math.max(1.5, (c.count / max) * 100) : 0}%;${c.count ? '' : 'min-height:0'}"></div>
        </div>`,
      )}
    </div>
    <div class="chart-axis">${cols.map((c) => html`<span>${label(c.score)}</span>`)}</div>
    <div class="legend">
      <span><i style="background:var(--chart-good)"></i>Qualify (${minScore}+) <strong>${fmt.number(total((s) => s >= minScore))}</strong></span>
      <span><i style="background:var(--chart-mid)"></i>Close (1–${minScore - 1}) <strong>${fmt.number(total((s) => s > 0 && s < minScore))}</strong></span>
      <span><i style="background:var(--chart-low)"></i>0 or less <strong>${fmt.number(total((s) => s <= 0))}</strong></span>
    </div>`;
}

function scoresCard(data) {
  const { config } = data;
  return html`
    <div class="card">
      <div class="card-head"><div><h2>Score distribution</h2><p>MIN_SCORE in .env sets where qualifying starts.</p></div></div>
      ${chart(data.scoreDistribution, config.minScore)}
      <div class="card-foot">
        <button class="btn btn-sm" data-action="recalculate" title="After editing SCORE_POINTS or MIN_SCORE: applies them to every scored company in seconds, without reading sites again">${icon('refresh')}Recalculate</button>
        <button class="btn btn-sm" data-action="fitcheck" ${config.ollama.problem ? 'disabled' : ''}
          title="${config.ollama.problem ?? `${config.ollama.model} reads each company near or above MIN_SCORE: other kinds of business lose 4 points, companies that do ${config.field.work} gain 1`}">${icon('sparkles')}AI check</button>
        ${config.ollama.problem ? html`<span class="muted small">Needs Ollama: ${config.ollama.problem}.</span>` : ''}
      </div>
    </div>`;
}

function sourcesCard(config) {
  const row = (state, name, hint, label) =>
    html`<li><span class="dot ${state}"></span><div class="name">${name}</div><span class="source-state ${state}">${label}</span><div class="hint">${hint}</div></li>`;
  const { hunter, ollama } = config;
  const mapsLast = (key) => Number(config.sources[key] === 'maps off');
  return html`
    <div class="card">
      <div class="card-head"><div><h2>Sources and services</h2><p>Keys live in <code>.env</code>; restart the UI after changing them.</p></div></div>
      <ul class="source-grid">
        ${SOURCES.filter(([key]) => key in config.sources).sort(([a], [b]) => mapsLast(a) - mapsLast(b)).map(([key, name, hint]) => {
          const on = config.sources[key];
          if (on === true) return row('on', name, hint.includes('_') ? 'Key set' : hint, 'On');
          if (key === 'list') return row('on', name, hint, 'Import');
          if (on === 'maps off') return row('', name, 'Maps aren’t searched: switch them on on the Setup page', 'Off');
          if (typeof on === 'string') return row('', name, hint, 'CLI only');
          return row('', name, `Needs ${hint}`, 'Off');
        })}
        ${row(
          hunter.enabled ? (hunter.used >= hunter.limit ? 'warn' : 'on') : '',
          'Hunter',
          hunter.enabled ? `${hunter.used} of ${hunter.limit} searches used this month` : 'Needs HUNTER_API_KEY',
          hunter.enabled ? (hunter.used >= hunter.limit ? 'Used up' : 'On') : 'Off',
        )}
        ${row(ollama.problem ? 'warn' : 'on', `Ollama · ${ollama.model}`, ollama.problem ?? 'AI check and opening lines, on this machine', ollama.problem ? 'Not ready' : 'Ready')}
      </ul>
    </div>`;
}

const JOB_ICONS = { discover: 'globe', enrich: 'target', fitcheck: 'sparkles', personalize: 'pencil', recalculate: 'refresh', send: 'send', inbox: 'inbox', openings: 'briefcase' };

function recentJobs(jobs) {
  const items = [...jobs.running, ...jobs.queued, ...jobs.history].slice(0, 4);
  return html`
    <div class="card">
      <div class="card-head"><div><h2>Recent jobs</h2><p>Since the UI started.</p></div><a class="btn btn-sm btn-ghost" href="#/jobs">All jobs ${icon('arrowRight')}</a></div>
      ${items.length === 0
        ? html`<p class="muted small">Nothing has run since the UI started. Jobs you start show up here and on the Jobs page.</p>`
        : html`<ul class="recent-jobs">${items.map(
            (job) => html`<li>
              <span class="label-icon tone-accent">${icon(JOB_ICONS[job.type] ?? 'activity')}</span>
              <div class="grow"><div class="job-name">${job.label}</div>
                <div class="muted small">${job.finishedAt ? `${fmt.ago(job.finishedAt)} · took ${fmt.duration(job.startedAt, job.finishedAt)}` : job.startedAt ? `running for ${fmt.duration(job.startedAt)}` : 'waiting in the queue'}</div></div>
              ${statusPill(job.status)}
            </li>`,
          )}</ul>`}
    </div>`;
}

/** Companies outside your cities: "Remote / India". */
function outsideRow({ country, companies, enriched, qualified, leads }) {
  return html`<tr>
    <td><a class="company-name" href="#/companies?city=outside">Remote${country ? ` / ${country}` : ''}</a><div class="sub-line">outside your cities, and ones you added</div></td>
    <td class="num">${fmt.number(companies)}</td>
    <td class="num"><div class="cell-progress">${fmt.number(enriched)}${progressBar(enriched, companies, enriched >= companies ? 'good' : '')}</div></td>
    <td class="num"><strong>${fmt.number(qualified)}</strong></td>
    <td class="num">${fmt.number(leads)}</td>
    <td class="muted" colspan="2">searched with all your cities</td>
  </tr>`;
}

function citiesCard(cities, outside) {
  return html`
    <div class="card flush">
      <div class="card-head"><div><h2>Cities</h2></div><a class="btn btn-sm btn-ghost" href="#/cities">Manage cities ${icon('arrowRight')}</a></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>City</th><th class="num">Companies</th><th class="num">Scored</th><th class="num">Qualify</th><th class="num">Contacts</th><th>Last discovered</th><th></th></tr></thead>
          <tbody>
            ${cities.length === 0
              ? html`<tr><td colspan="7">${emptyState('mapPin', 'No cities yet', html`<a href="#/cities">Add your first city</a> to start finding companies.`)}</td></tr>`
              : cities.map(
                  (c) => html`<tr>
                    <td><a class="company-name" href="#/companies?city=${c.id}">${c.name}</a> ${c.active ? '' : html`<span class="pill">off</span>`}<div class="sub-line">${c.state ?? ''}</div></td>
                    <td class="num">${fmt.number(c.companies)}</td>
                    <td class="num"><div class="cell-progress">${fmt.number(c.enriched)}${progressBar(c.enriched, c.companies, c.enriched >= c.companies ? 'good' : '')}</div></td>
                    <td class="num"><strong>${fmt.number(c.qualified)}</strong></td>
                    <td class="num">${fmt.number(c.leads)}</td>
                    <td class="muted">${fmt.ago(c.lastDiscoveredAt)}</td>
                    <td class="actions-cell"><div class="actions">
                      <button class="btn btn-sm" data-action="discover" data-city="${c.name}" ${c.active ? '' : 'disabled'}>Discover</button>
                      <button class="btn btn-sm" data-action="score" data-city="${c.name}" ${c.companies - c.enriched > 0 ? '' : 'disabled'}>Score</button>
                    </div></td>
                  </tr>`,
                )}
            ${outside && cities.length > 0 ? outsideRow(outside) : ''}
          </tbody>
        </table>
      </div>
    </div>`;
}

export async function render(root) {
  const [data, jobs, pilot] = await Promise.all([
    api.overview(),
    api.jobs().catch(() => ({ running: [], queued: [], history: [] })),
    // An older server has no autopilot: the page works without the Today card's sending lines.
    api.autopilot().catch(() => null),
  ]);
  const sent = SENT_STATUSES.reduce((sum, status) => sum + (data.leadsByStatus[status] ?? 0), 0);

  root.innerHTML = html`
    <div class="page-header">
      <div>
        <h1>Overview</h1>
        <p>Find ${data.config.field.companies}, score how well they fit you, then reach out. <a href="#/setup">Change what you look for</a></p>
      </div>
      ${data.config.dryRun ? html`<div class="actions"><span class="pill status-sent" title="Real sending is switched on on the Setup page. Until then sending writes to logs/dry-run.log instead">${icon('info')}Dry run on</span></div>` : ''}
    </div>

    ${today(data, pilot)}

    ${funnel(data, sent)}

    <div class="overview-grid">
      <div>${pipeline(data, sent)}</div>
      <div>
        ${scoresCard(data)}
        ${recentJobs(jobs)}
      </div>
    </div>

    ${citiesCard(data.cities, data.outside)}
    ${sourcesCard(data.config)}`.toString();

  const fileInput = root.querySelector('input[name="list-file"]');
  root.onchange = (event) => {
    if (event.target.matches('input[data-action="autopilot"]')) {
      const on = event.target.checked;
      withBusy(null, async () => {
        await api.setAutopilot(on);
        toast(on ? 'Autopilot on' : 'Autopilot off: nothing goes out unless you press Send', 'success');
        await render(root);
      });
    }
    if (event.target === fileInput && fileInput.files?.length) {
      const file = fileInput.files[0];
      fileInput.value = '';
      const product = data.config.field.products && window.confirm(
        `Import ${file.name}.\n\nDoes every company on this list build its own product (an accelerator's portfolio, say)?\n\nOK: yes, mark them all as product companies.\nCancel: no, let their websites and the AI check decide (the DPIIT list).`,
      );
      withBusy(null, async () => {
        const job = await api.importList(file, product);
        toast(`Importing ${file.name}: ${job.label}`, 'success');
        window.dispatchEvent(new CustomEvent('job:started', { detail: job }));
      });
    }
  };

  root.onclick = (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, city } = button.dataset;
    if (action === 'import-list') {
      fileInput?.click();
      return;
    }
    withBusy(button, async () => {
      if (action === 'discover-all') await startJob({ type: 'discover' });
      if (action === 'discover-yc') await startJob({ type: 'discover', source: 'yc' });
      if (action === 'retry-unreachable') await startJob({ type: 'enrich', retryUnreachable: true });
      if (action === 'reread') await startJob({ type: 'enrich', reread: true, hunter: false });
      if (action === 'score-all') await startJob({ type: 'enrich' });
      if (action === 'score-sample') await startJob({ type: 'enrich', limit: 100 });
      if (action === 'discover') await discoverCity(city);
      if (action === 'score') await scoreCity(city);
      if (action === 'recalculate') await startJob({ type: 'recalculate' });
      if (action === 'fitcheck') await startJob({ type: 'fitcheck' });
    });
  };
}
