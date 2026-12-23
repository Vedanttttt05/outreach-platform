import { ICON_PATHS } from './icons.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);

class SafeHtml {
  constructor(value) {
    this.value = value;
  }
  toString() {
    return this.value;
  }
}

/** Marks a string as already-safe HTML. */
export const raw = (value) => new SafeHtml(String(value));

const renderValue = (value) => {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  if (value === null || value === undefined || value === false) return '';
  return esc(value);
};

/** Template tag that escapes every interpolated value unless it is html`` output or raw(). */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((value, i) => {
    out += renderValue(value) + strings[i + 1];
  });
  return new SafeHtml(out);
}

/** A line icon from icons.js, drawn in the text color. */
export const icon = (name, cls = '') =>
  raw(`<svg class="icon${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[name] ?? ''}</svg>`);

export const fmt = {
  number: (n) => new Intl.NumberFormat('en-IN').format(n ?? 0),
  /** 4,444 → 4.4k, for chart labels. */
  compact(n) {
    if (n >= 10_000) return `${Math.round(n / 1000)}k`;
    if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
    return String(n ?? 0);
  },
  percent: (part, whole) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—'),
  date: (iso) => (iso ? new Date(iso).toLocaleString() : '—'),
  ago(iso) {
    if (!iso) return 'never';
    const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
    if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
    return `${Math.round(seconds / 86400)} d ago`;
  },
  duration(start, end) {
    const seconds = Math.round(((end ? new Date(end) : new Date()).getTime() - new Date(start).getTime()) / 1000);
    return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  },
  /** Time left at the pace so far, or '' while there is too little to go on. */
  eta(startedAt, done, total) {
    const elapsed = (Date.now() - new Date(startedAt).getTime()) / 1000;
    if (!total || done <= 0 || done >= total || elapsed < 15) return '';
    const left = ((total - done) * elapsed) / done;
    if (left < 60) return 'under a minute left';
    if (left < 3600) return `about ${Math.round(left / 60)} min left`;
    return `about ${(left / 3600).toFixed(1).replace(/\.0$/, '')} h left`;
  },
};

const TOAST_ICONS = { success: 'check', error: 'alert', info: 'info' };

export function toast(message, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  el.innerHTML = html`<span class="toast-icon">${icon(TOAST_ICONS[kind] ?? 'info')}</span><span>${message}</span>`.toString();
  document.getElementById('toasts').append(el);
  setTimeout(
    () => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 200);
    },
    kind === 'error' ? 8000 : 4500,
  );
}

export function scoreBadge(score, minScore) {
  if (score === null || score === undefined) return html`<span class="score score-none" title="Not scored yet">–</span>`;
  const level = score >= minScore ? 'good' : score > 0 ? 'mid' : 'bad';
  return html`<span class="score score-${level}" title="Score ${score}; qualifies at ${minScore}">${score}</span>`;
}

export const pill = (text, cls = '') => html`<span class="pill ${cls}">${text}</span>`;
export const confidencePill = (c) => {
  const level = String(c).toLowerCase();
  return html`<span class="pill conf conf-${level}" title="How likely this address reaches someone who can hire: ${level}">${level}</span>`;
};
export const statusPill = (s) => pill(String(s).replace('_', ' ').toLowerCase(), `status-${String(s).toLowerCase()}`);

export function progressBar(done, total, cls = '') {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return html`<div class="bar ${cls}" title="${done} / ${total}"><div style="width:${pct}%"></div></div>`;
}

/** A centered message with an icon, for lists and tables with nothing in them. */
export function emptyState(iconName, title, text = '') {
  return html`<div class="empty"><span class="empty-icon">${icon(iconName)}</span><div class="empty-title">${title}</div>${text ? html`<div class="empty-text">${text}</div>` : ''}</div>`;
}

export const loading = (text = 'Loading…') => html`<div class="loading"><span class="spinner"></span>${text}</div>`;

/** The pager under a list: "1–50 of 2,451 emails" and previous/next. `noun` is [singular, plural]. */
export function pagerBar(data, [one, many]) {
  if (data.total === 0) return html`<span class="muted">No ${many}</span>`;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const first = data.total === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const last = Math.min(data.total, data.page * data.pageSize);
  return html`
    <span class="muted">${fmt.number(first)}–${fmt.number(last)} of <strong>${fmt.number(data.total)}</strong> ${data.total === 1 ? one : many}</span>
    <div class="actions">
      <span class="muted small">Page ${data.page} of ${fmt.number(pages)}</span>
      <button class="btn btn-sm" data-page="${data.page - 1}" ${data.page <= 1 ? 'disabled' : ''} title="Previous page">${icon('chevronLeft')} Previous</button>
      <button class="btn btn-sm" data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''} title="Next page">Next ${icon('chevronRight')}</button>
    </div>`;
}

// ─── Drawer ──────────────────────────────────────────────────────────────────

export function openDrawer(content) {
  const drawer = document.getElementById('drawer');
  drawer.innerHTML = content.toString();
  drawer.hidden = false;
  document.getElementById('drawer-backdrop').hidden = false;
  drawer.scrollTop = 0;
}

export function closeDrawer() {
  const drawer = document.getElementById('drawer');
  const wasOpen = !drawer.hidden;
  drawer.hidden = true;
  document.getElementById('drawer-backdrop').hidden = true;
  if (wasOpen) window.dispatchEvent(new CustomEvent('drawer:closed'));
}

export const drawerOpen = () => !document.getElementById('drawer').hidden;

/** The autopilot's on/off switch (Overview and Outreach); its input has data-action="autopilot". */
export const autopilotSwitch = (on) =>
  html`<label class="switch-row" title="${on ? 'Turn the autopilot off: nothing goes out unless you press Send' : 'Turn the autopilot on'}"><span class="switch"><input type="checkbox" data-action="autopilot" ${on ? 'checked' : ''}><span></span></span>Autopilot ${on ? 'on' : 'off'}</label>`;

/** The round close button at the top of the drawer. */
export const drawerClose = () => html`<button class="icon-btn drawer-close" data-action="close" title="Close (Esc)">${icon('x')}</button>`;

/** Disables a button while an async action runs, and reports errors as toasts. */
export async function withBusy(button, action) {
  if (button) {
    button.disabled = true;
    button.classList.add('busy');
  }
  try {
    return await action();
  } catch (error) {
    toast(error.message, 'error');
    return undefined;
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove('busy');
    }
  }
}
