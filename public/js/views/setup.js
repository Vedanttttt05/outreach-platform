import { startJob } from '../actions.js';
import { api } from '../api.js';
import { fmt, html, icon, toast, withBusy } from '../ui.js';

/** Your answers differ from what's saved: the page isn't redrawn over them. */
let unsaved = false;
export const hasUnsaved = () => unsaved;
window.addEventListener('beforeunload', (event) => {
  if (unsaved && location.hash.startsWith('#/setup')) event.preventDefault();
});

const TEMPLATE_LABELS = {
  initial: 'Internship: first email',
  followup1: 'Internship: follow-up 1',
  followup2: 'Internship: follow-up 2',
  'job-initial': 'Job: first email',
  'job-followup1': 'Job: follow-up 1',
  'job-followup2': 'Job: follow-up 2',
  linkedin: 'LinkedIn note',
};

const list = (text) => text.split(/[,\n]/).map((word) => word.trim()).filter(Boolean);
const sameText = (a, b) => a.replace(/\r\n/g, '\n').trim() === b.replace(/\r\n/g, '\n').trim();

const field = (name, label, value, { hint = '', placeholder = '', optional = false, max = 160 } = {}) => html`
  <label class="field"><span class="field-label">${label}${optional ? html` <em>optional</em>` : ''}</span>
    <input type="text" name="${name}" value="${value ?? ''}" placeholder="${placeholder}" maxlength="${max}">
    ${hint ? html`<small>${hint}</small>` : ''}
  </label>`;

/** Where each unfinished step is done. */
const STEP_LINKS = { profile: '#setup-form', name: '#settings', resume: '#settings', gmail: '#settings', live: '#settings', city: '#/cities', companies: '#/', ollama: 'https://ollama.com/download' };

/** What's left before the first email; one quiet line once it's all done. */
function checklist({ steps }) {
  const needed = steps.filter((step) => !step.optional);
  const done = needed.filter((step) => step.done).length;
  if (done === needed.length) return html`<div class="banner banner-quiet">${icon('check')}<div>Everything is set up and emails go out for real.</div></div>`;
  return html`<section class="card">
    <div class="card-head"><div><h2>Before your first email</h2><p>${done} of ${needed.length} done.</p></div></div>
    <ul class="checklist">${steps.map((step) => {
      const href = STEP_LINKS[step.key];
      const label = html`${step.label}${step.optional ? html` <em class="muted">optional</em>` : ''}`;
      return html`<li class="${step.done ? 'done' : ''}"><span class="tick">${step.done ? icon('check') : ''}</span>${step.done
        ? label
        : href.startsWith('http') ? html`<a href="${href}" target="_blank" rel="noopener">${label} ↗</a>` : href.startsWith('#/') ? html`<a href="${href}">${label}</a>` : html`<a href="#/setup" data-goto="${href}">${label}</a>`}</li>`;
    })}</ul>
  </section>`;
}

/** Your name, resume and Gmail: saved on this computer, each with its own button. */
function settingsCard(s) {
  const file = (kind, label, name, hint) => html`
    <div class="field"><span class="field-label">${label}</span>
      <div class="file-row">${name ? html`<span class="attachment" title="The name it's sent under">${icon('paperclip')}${name}</span>` : html`<span class="muted small">none yet</span>`}
        <label class="btn btn-sm">${name ? 'Replace' : 'Upload'} PDF<input type="file" accept="application/pdf,.pdf" data-resume="${kind}" class="visually-hidden"></label></div>
      <small>${hint}</small>
    </div>`;
  return html`<section class="card pick-form settings" id="settings">
    <div class="card-head"><div><h2>Sending</h2><p>Kept on this computer only, in its <code>.env</code> file.</p></div></div>
    <form data-form="name" class="field" autocomplete="off"><label class="field-label" for="set-name">Your name</label>
      <div class="file-row"><input type="text" id="set-name" name="senderName" value="${s.name ?? ''}" placeholder="Asha Rao" maxlength="80"><button class="btn btn-sm">Save name</button></div>
      <small>Emails are signed with it.</small>
    </form>
    ${file('internship', 'Resume', s.resume.internship, 'Attached to every first email.')}
    ${file('job', html`Resume for job emails <em>optional</em>`, s.resume.job, 'If the one above asks for an internship.')}
    <form data-form="gmail" class="field" autocomplete="off"><span class="field-label">Gmail ${s.gmail.connected ? html`<span class="pill conf-high">connected</span>` : ''}</span>
      <input type="email" name="gmailUser" value="${s.gmail.user ?? ''}" placeholder="you@gmail.com" aria-label="Gmail address" autocomplete="off">
      <input type="password" name="gmailPassword" placeholder="${s.gmail.connected ? 'App password (saved; leave empty to keep it)' : 'App password, 16 letters'}" aria-label="App password" autocomplete="new-password">
      <small>Not your normal password. With 2-Step Verification on, make an app password at <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">myaccount.google.com/apppasswords ↗</a>. The test logs in and sends nothing.</small>
      <div><button class="btn btn-sm">${s.gmail.connected ? 'Test connection' : 'Test and save'}</button></div>
    </form>
    <div class="field"><span class="field-label">Real sending</span>
      <div class="file-row">${s.dryRun
        ? html`<span class="muted small">Off: emails are only written to a log file.</span><button type="button" class="btn btn-sm" data-live="true">Switch on</button>`
        : html`<span class="small">On: approved emails go out for real.</span><button type="button" class="btn btn-sm" data-live="false">Switch off</button>`}</div>
    </div>
  </section>`;
}

/** Who gets a first email, and whether maps are searched. Only for fields that tell their companies apart. */
function targetingCard(t) {
  if (!t.available) return '';
  const { emailed, agency, unclear, not_fit: other, large } = t.approved;
  const some = (n, one, many) => (n ? `${fmt.number(n)} ${n === 1 ? one : many}` : '');
  const waiting = [
    some(agency, 'agency', 'agencies'),
    some(unclear, 'unclear one', 'unclear ones'),
    some(other, 'in another line of business', 'in other lines of business'),
    some(large, 'too big for a cold email', 'too big for a cold email'),
  ].filter(Boolean);
  const total = emailed + agency + unclear + other + large;
  const chosen = t.whoToEmail === 'product';
  const radio = (value, label) => html`<label><input type="radio" name="whoToEmail" value="${value}" ${t.whoToEmail === value ? 'checked' : ''}> ${label}</label>`;
  return html`<section class="card pick-form settings" id="targeting">
    <div class="card-head"><div><h2>Who to email</h2><p>Saved as you choose. It counts for auto-approve, the autopilot and every email, follow-ups too.</p></div></div>
    <fieldset class="field"><legend class="field-label">Emails go to</legend>
      <div class="choice">${radio('product', 'Product companies, and others that are hiring')}${radio('everyone', 'Every company that qualifies')}</div>
      <small>With the first choice, agencies never get one, even while they’re hiring, and a company that isn’t clear waits until you say what it is. The same goes for follow-ups to companies you already wrote to: the Outreach page shows which are on hold. Companies you add yourself get theirs either way.</small>
      ${total
        ? html`<small>Of the ${fmt.number(total)} companies you’ve approved, ${fmt.number(emailed)} ${chosen ? 'are of that kind' : 'would still get their email'}.${waiting.length ? ` ${chosen ? 'These wait' : 'These would wait'}: ${waiting.join(', ')}.` : ''}</small>`
        : ''}
      ${t.unchecked
        ? html`<div class="file-row"><small>${fmt.number(t.unchecked)} ${t.unchecked === 1 ? 'company is' : 'companies are'} unclear only because ${t.unchecked === 1 ? 'its site was' : 'their sites were'} read before the app looked for this.</small>
            <button type="button" class="btn btn-sm" data-check title="Reads their sites again in the background, the best first. Nothing is sent.">Check them now</button></div>`
        : ''}
    </fieldset>
    <div class="field"><span class="field-label">Map listings</span>
      <div><label class="switch-row"><span class="switch"><input type="checkbox" name="searchMaps" ${t.searchMaps ? 'checked' : ''}><span></span></span>Search maps too</label></div>
      <small>Most of what maps list are agencies. Off, new companies come from YC, Hacker News, Wikidata and lists you import. Companies already found stay either way, and the Cities page can still search maps for one city.</small>
    </div>
  </section>`;
}

const sampleRow = (sample = {}) => html`
  <div class="sample" data-sample>
    <div class="sample-head"><strong>Work sample</strong><button type="button" class="btn btn-sm btn-ghost btn-danger" data-action="remove-sample">${icon('x')}Remove</button></div>
    ${field('name', 'Name', sample.name, { placeholder: 'College fest campaign', hint: 'Only you see this.', max: 120 })}
    <label class="field"><span class="field-label">In one sentence</span>
      <textarea name="pitch" rows="2" maxlength="400" placeholder="I ran Instagram ads for my college fest that sold 600 tickets">${sample.pitch ?? ''}</textarea>
      <small>It goes into emails as you write it, so say it the way you would to a person.</small>
    </label>
    ${field('tech', 'Tools used', (sample.tech ?? []).join(', '), { optional: true, placeholder: 'Meta Ads, Canva', max: 400 })}
    ${field('topics', 'Kinds of company it suits', (sample.topics ?? []).join(', '), { optional: true, placeholder: 'events, hospitality', hint: 'For a company whose main business is one of these, by its own words, this is the one to mention.', max: 600 })}
    ${field('url', 'Link', sample.url, { optional: true, placeholder: 'https://', max: 300 })}
    <label class="switch-row"><span class="switch"><input type="checkbox" name="fallback" ${sample.fallback ? 'checked' : ''}><span></span></span>Mention this one when no sample clearly matches a company</label>
  </div>`;

function form({ profile, fields }) {
  return html`
    <form class="pick-form setup-form" id="setup-form" autocomplete="off" novalidate>
      <section class="card">
        <div class="card-head"><div><h2>Your field</h2><p>Decides which companies are searched for, and how they're scored and described.</p></div></div>
        <label class="field"><span class="field-label">Field</span>
          <select name="field">${fields.map((f) => html`<option value="${f.key}" ${f.key === profile.field ? 'selected' : ''}>${f.label}</option>`)}</select>
          <small data-field-note></small>
        </label>
        <div class="setup-group" data-custom>
          ${field('customName', 'Name of your field', profile.custom.name, { placeholder: 'architecture', max: 60 })}
          ${field('nameWords', 'Words in these companies’ names', profile.custom.nameWords.join(', '), { placeholder: 'architects, design associates', hint: 'Separated by commas. Maps are searched for these, in names and in business categories.', max: 1000 })}
          ${field('siteWords', 'Words on their websites', profile.custom.siteWords.join(', '), { placeholder: 'residential design, urban planning, landscape', hint: 'The work you want to do, as they would describe it. A site with any of these scores 3 points.', max: 1000 })}
        </div>
      </section>

      <section class="card">
        <div class="card-head"><div><h2>What you want</h2></div></div>
        <fieldset class="field"><legend class="field-label">Emails ask for</legend>
          <div class="choice">
            <label><input type="radio" name="ask" value="internship" ${profile.ask === 'internship' ? 'checked' : ''}> An internship</label>
            <label><input type="radio" name="ask" value="job" ${profile.ask === 'job' ? 'checked' : ''}> A full-time job</label>
          </div>
          <small>You can change it for a single company in Review.</small>
        </fieldset>
        ${field('role', 'Kind of work', profile.role, { hint: 'As in “a … internship”.', max: 60 })}
        ${field('jobTitle', 'Job title', profile.jobTitle, { hint: 'As in “I’d like to join your team as a …”.', max: 60 })}
      </section>

      <section class="card">
        <div class="card-head"><div><h2>About you</h2></div></div>
        ${field('intro', 'Who you are', profile.intro, { hint: 'Follows your name: “I’m Asha, …”. Start with “a” or “an”.' })}
        ${field('graduation', 'When you graduate', profile.graduation, { optional: true, placeholder: 'May 2027', hint: 'For job emails. Leave it empty if you aren’t studying.', max: 40 })}
        ${field('portfolio', 'Portfolio', profile.links.portfolio, { optional: true, placeholder: 'https://', max: 300 })}
        ${field('github', 'GitHub', profile.links.github, { optional: true, placeholder: 'https://github.com/…', max: 300 })}
        ${field('linkedin', 'LinkedIn', profile.links.linkedin, { optional: true, placeholder: 'https://www.linkedin.com/in/…', max: 300 })}
      </section>

      <section class="card">
        <div class="card-head"><div><h2>Your work</h2><p>Each email mentions the sample that matches that company: its main business, or the most tools you both use. Leave it empty and emails skip that part.</p></div></div>
        <div id="samples">${profile.samples.map(sampleRow)}</div>
        <div><button type="button" class="btn btn-sm" data-action="add-sample">${icon('plus')}Add a sample</button></div>
      </section>

      <details class="card setup-emails">
        <summary><h2>Email wording</h2></summary>
        <label class="field"><span class="field-label">Email</span>
          <select name="template">${Object.entries(TEMPLATE_LABELS).map(([name, label]) => html`<option value="${name}">${label}</option>`)}</select>
        </label>
        <label class="field"><span class="field-label">Text</span>
          <textarea name="templateText" rows="16" spellcheck="true"></textarea>
          <small>Words in double braces are filled in for each company. First emails start with a “Subject:” line.</small>
        </label>
        <div><button type="button" class="btn btn-sm" data-action="reset-template">${icon('refresh')}Use the original text</button></div>
      </details>
    </form>`;
}

export async function render(root) {
  const [data, first, targeting] = await Promise.all([api.profile(), api.settings(), api.targeting()]);
  const { profile, fields, templates } = data;
  /** Templates you changed, by name. */
  const edited = { ...profile.templates };
  unsaved = false;

  root.innerHTML = html`
    <div class="page-header">
      <div><h1>Setup</h1><p>${data.saved ? 'Who your emails say you are, and the companies you look for.' : 'Start here: say who you are and what you’re looking for. Nothing is sent until you approve it.'}</p></div>
      <div class="actions"><button class="btn btn-primary" data-action="save">${icon('check')}Save</button></div>
    </div>
    <div id="setup-steps">${checklist(first)}</div>
    <div class="setup-grid">
      <div><div id="setup-settings">${settingsCard(first)}</div><div id="setup-targeting">${targetingCard(targeting)}</div>${form(data)}</div>
      <aside class="card setup-preview">
        <div class="card-head"><div><h2>Your first email</h2><p>With a made-up company.</p></div></div>
        <div id="setup-preview"></div>
      </aside>
    </div>`.toString();

  const formEl = root.querySelector('#setup-form');
  const { elements } = formEl;
  const samplesEl = root.querySelector('#samples');
  const value = (name) => elements[name].value.trim();

  const collect = () => ({
    field: value('field'),
    custom: { name: value('customName'), nameWords: list(value('nameWords')), siteWords: list(value('siteWords')) },
    role: value('role'),
    jobTitle: value('jobTitle'),
    intro: value('intro').replace(/[\s.,]+$/, ''),
    ask: elements.ask.value,
    graduation: value('graduation'),
    links: { portfolio: value('portfolio'), github: value('github'), linkedin: value('linkedin') },
    samples: [...samplesEl.querySelectorAll('[data-sample]')]
      .map((row) => {
        const get = (name) => row.querySelector(`[name="${name}"]`).value.trim();
        return { name: get('name'), pitch: get('pitch'), tech: list(get('tech')), topics: list(get('topics')), url: get('url'), fallback: row.querySelector('[name="fallback"]').checked || undefined };
      })
      .filter((sample) => sample.name || sample.pitch),
    templates: edited,
  });

  const showField = () => {
    const chosen = fields.find((f) => f.key === value('field'));
    root.querySelector('[data-custom]').hidden = chosen.key !== 'custom';
    root.querySelector('[data-field-note]').textContent =
      (chosen.companies ? `Looks for ${chosen.companies}.` : 'You describe the companies below.') +
      (chosen.key === 'custom' ? ' Read the first emails closely before approving them.' : chosen.experimental ? ' This field is new: read the first emails closely before approving them.' : '');
    elements.role.placeholder = chosen.defaults.role || 'the work you want';
    elements.jobTitle.placeholder = chosen.defaults.jobTitle || 'what you’d be hired as';
    elements.intro.placeholder = chosen.defaults.intro || 'a final-year student';
  };

  const showTemplate = () => {
    const name = value('template');
    elements.templateText.value = edited[name] ?? templates[name];
  };

  const previewEl = root.querySelector('#setup-preview');
  let previewId = 0;
  let timer = null;
  const showPreview = async () => {
    const current = ++previewId;
    try {
      const { subject, text } = await api.previewProfile(collect());
      if (current !== previewId) return;
      previewEl.innerHTML = html`<div class="mail"><dl class="mail-head"><dt>Subject</dt><dd><strong>${subject}</strong></dd></dl><div class="mail-body">${text}</div></div>`.toString();
    } catch (error) {
      if (current === previewId) previewEl.innerHTML = html`<p class="muted small">${error.message}</p>`.toString();
    }
  };
  const changed = () => {
    unsaved = true;
    clearTimeout(timer);
    timer = setTimeout(showPreview, 350);
  };

  const save = async () => {
    const next = collect();
    let result = await api.saveProfile(next, false);
    if (!result.saved) {
      const { scored, approved } = result.cost;
      const ok = confirm(
        `This looks for a different kind of company, so scoring starts over.\n\n` +
          `• Sending is paused until you resume it on the Outreach page\n` +
          `• ${approved === 1 ? "1 approved email that hasn't gone out returns" : `${fmt.number(approved)} approved emails that haven't gone out return`} to Review\n` +
          `• ${fmt.number(scored)} companies are read and scored again, which can take hours\n\n` +
          `Emails already sent and their replies stay as they are. Continue?`,
      );
      if (!ok) return;
      result = await api.saveProfile(next, true);
    }
    unsaved = false;
    if (result.started.length > 0) {
      toast('Saved. Searching for the new kind of company; sending is paused.', 'success');
      window.dispatchEvent(new CustomEvent('job:started'));
    } else {
      toast(data.saved ? 'Saved' : 'Saved. Next: add a city to search in.', 'success');
      if (!data.saved) {
        location.hash = '#/cities'; // draws that page
        return;
      }
    }
    await render(root);
  };

  // Name, resume, Gmail and real sending save on their own; the answers in the form below stay as typed.
  const settingsEl = root.querySelector('#setup-settings');
  const show = (settings) => {
    settingsEl.innerHTML = settingsCard(settings).toString();
    root.querySelector('#setup-steps').innerHTML = checklist(settings).toString();
    showPreview();
  };
  settingsEl.addEventListener('submit', (event) => {
    event.preventDefault();
    const { form: kind } = event.target.dataset;
    const { senderName, gmailUser, gmailPassword } = event.target.elements;
    withBusy(event.target.querySelector('button'), async () => {
      if (kind === 'name') {
        show(await api.saveName(senderName.value));
        toast('Name saved', 'success');
      } else {
        show(await api.connectGmail(gmailUser.value, gmailPassword.value));
        toast('Gmail works: the login was accepted for sending and for reading replies', 'success');
      }
    });
  });
  settingsEl.addEventListener('change', (event) => {
    const { resume } = event.target.dataset;
    const file = event.target.files?.[0];
    if (!resume || !file) return;
    withBusy(null, async () => {
      if (file.size > 10 * 1024 * 1024) throw new Error('That file is over 10 MB. Export a smaller PDF.');
      show(await api.uploadResume(resume, file));
      toast('Resume saved: it goes out with the next emails', 'success');
    });
  });
  settingsEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-live]');
    if (!button) return;
    const live = button.dataset.live === 'true';
    if (live && !confirm('Approved emails will go out for real from your Gmail, in sending hours. Continue?')) return;
    withBusy(button, async () => {
      show(await api.setLive(live));
      toast(live ? 'Real sending is on' : 'Real sending is off', 'success');
    });
  });

  const targetingEl = root.querySelector('#setup-targeting');
  targetingEl.addEventListener('change', (event) => {
    const { name, value: chosen, checked } = event.target;
    withBusy(null, async () => {
      const saved = await api.setTargeting(name === 'searchMaps' ? { searchMaps: checked } : { whoToEmail: chosen });
      targetingEl.innerHTML = targetingCard(saved).toString();
      const said = name === 'searchMaps' ? (checked ? 'Maps are searched from now on' : 'Maps aren’t searched any more') : chosen === 'product' ? 'First emails go to product companies, and others that are hiring' : 'First emails go to every company that qualifies';
      toast(said, 'success');
    }).then(async (done) => {
      // It wasn't saved: show what is.
      if (done === undefined) targetingEl.innerHTML = targetingCard(await api.targeting().catch(() => targeting)).toString();
    });
  });

  targetingEl.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-check]');
    if (button) withBusy(button, () => startJob({ type: 'enrich', unchecked: true }));
  });

  formEl.onsubmit = (event) => {
    event.preventDefault();
    withBusy(root.querySelector('[data-action="save"]'), save);
  };

  root.oninput = (event) => {
    if (!formEl.contains(event.target)) return;
    if (event.target.name === 'template' || event.target.name === 'field') return;
    if (event.target.name === 'templateText') {
      const name = value('template');
      if (sameText(event.target.value, templates[name]) || !event.target.value.trim()) delete edited[name];
      else edited[name] = event.target.value;
    }
    changed();
  };

  root.onchange = (event) => {
    if (!formEl.contains(event.target)) return;
    // One sample at most is the one for when none matches.
    if (event.target.name === 'fallback' && event.target.checked) {
      for (const other of samplesEl.querySelectorAll('[name="fallback"]')) if (other !== event.target) other.checked = false;
    }
    if (event.target.name === 'template') showTemplate();
    if (event.target.name === 'field') {
      // The last field's wording would be wrong here ("a backend internship" in marketing).
      if (value('role') === profile.role) elements.role.value = value('field') === profile.field ? profile.role : '';
      if (value('jobTitle') === profile.jobTitle) elements.jobTitle.value = value('field') === profile.field ? profile.jobTitle : '';
      showField();
      changed();
    }
  };

  root.onclick = (event) => {
    const goto = event.target.closest('[data-goto]');
    if (goto) {
      event.preventDefault();
      root.querySelector(goto.dataset.goto).scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action } = button.dataset;
    if (action === 'save') withBusy(button, save);
    if (action === 'add-sample') {
      samplesEl.insertAdjacentHTML('beforeend', sampleRow().toString());
      samplesEl.lastElementChild.querySelector('input').focus();
    }
    if (action === 'remove-sample') {
      button.closest('[data-sample]').remove();
      changed();
    }
    if (action === 'reset-template') {
      delete edited[value('template')];
      showTemplate();
      changed();
    }
  };

  showField();
  showTemplate();
  showPreview();
}
