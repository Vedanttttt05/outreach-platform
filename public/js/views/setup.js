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

const sampleRow = (sample = {}) => html`
  <div class="sample" data-sample>
    <div class="sample-head"><strong>Work sample</strong><button type="button" class="btn btn-sm btn-ghost btn-danger" data-action="remove-sample">${icon('x')}Remove</button></div>
    ${field('name', 'Name', sample.name, { placeholder: 'College fest campaign', hint: 'Only you see this.', max: 120 })}
    <label class="field"><span class="field-label">In one sentence</span>
      <textarea name="pitch" rows="2" maxlength="400" placeholder="I ran Instagram ads for my college fest that sold 600 tickets">${sample.pitch ?? ''}</textarea>
      <small>It goes into emails as you write it, so say it the way you would to a person.</small>
    </label>
    ${field('tech', 'Tools used', (sample.tech ?? []).join(', '), { optional: true, placeholder: 'Meta Ads, Canva', max: 400 })}
    ${field('topics', 'Kinds of company it suits', (sample.topics ?? []).join(', '), { optional: true, placeholder: 'events, hospitality', hint: 'Words from their websites: a match picks this sample for that company.', max: 600 })}
    ${field('url', 'Link', sample.url, { optional: true, placeholder: 'https://', max: 300 })}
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
        <div class="card-head"><div><h2>About you</h2><p>Your name, Gmail and resume file are in <code>.env</code>.</p></div></div>
        ${field('intro', 'Who you are', profile.intro, { hint: 'Follows your name: “I’m Asha, …”. Start with “a” or “an”.' })}
        ${field('graduation', 'When you graduate', profile.graduation, { optional: true, placeholder: 'May 2027', hint: 'For job emails. Leave it empty if you aren’t studying.', max: 40 })}
        ${field('portfolio', 'Portfolio', profile.links.portfolio, { optional: true, placeholder: 'https://', max: 300 })}
        ${field('github', 'GitHub', profile.links.github, { optional: true, placeholder: 'https://github.com/…', max: 300 })}
        ${field('linkedin', 'LinkedIn', profile.links.linkedin, { optional: true, placeholder: 'https://www.linkedin.com/in/…', max: 300 })}
      </section>

      <section class="card">
        <div class="card-head"><div><h2>Your work</h2><p>Each email mentions the sample closest to that company. Leave it empty and emails skip that part.</p></div></div>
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
  const data = await api.profile();
  const { profile, fields, templates } = data;
  /** Templates you changed, by name. */
  const edited = { ...profile.templates };
  unsaved = false;

  root.innerHTML = html`
    <div class="page-header">
      <div><h1>Setup</h1><p>${data.saved ? 'Who your emails say you are, and the companies you look for.' : 'Start here: say who you are and what you’re looking for. Nothing is sent until you approve it.'}</p></div>
      <div class="actions"><button class="btn btn-primary" data-action="save">${icon('check')}Save</button></div>
    </div>
    <div class="setup-grid">
      <div>${form(data)}</div>
      <aside class="card setup-preview">
        <div class="card-head"><div><h2>Your first email</h2><p>With a made-up company.</p></div></div>
        <div id="setup-preview"></div>
        ${data.senderName ? '' : html`<p class="warn-text small">Set SENDER_NAME in .env: emails are signed with it.</p>`}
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
        return { name: get('name'), pitch: get('pitch'), tech: list(get('tech')), topics: list(get('topics')), url: get('url') };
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

  formEl.onsubmit = (event) => {
    event.preventDefault();
    withBusy(root.querySelector('[data-action="save"]'), save);
  };

  root.oninput = (event) => {
    if (event.target.name === 'template' || event.target.name === 'field') return;
    if (event.target.name === 'templateText') {
      const name = value('template');
      if (sameText(event.target.value, templates[name]) || !event.target.value.trim()) delete edited[name];
      else edited[name] = event.target.value;
    }
    changed();
  };

  root.onchange = (event) => {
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
