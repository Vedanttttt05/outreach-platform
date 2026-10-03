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

export const fmt = {
  number: (n) => new Intl.NumberFormat('en-IN').format(n ?? 0),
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
};

export function toast(message, kind = 'info') {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.textContent = message;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 8000 : 4500);
}

export function scoreBadge(score, minScore) {
  if (score === null || score === undefined) return html`<span class="score score-none" title="Not scored yet">–</span>`;
  const level = score >= minScore ? 'good' : score > 0 ? 'mid' : 'bad';
  return html`<span class="score score-${level}" title="Score ${score}; qualifies at ${minScore}">${score}</span>`;
}

export const pill = (text, cls = '') => html`<span class="pill ${cls}">${text}</span>`;
export const confidencePill = (c) => pill(c, `conf-${String(c).toLowerCase()}`);
export const statusPill = (s) => pill(String(s).replace('_', ' ').toLowerCase(), `status-${String(s).toLowerCase()}`);

export function progressBar(done, total) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return html`<div class="bar" title="${done} / ${total}"><div style="width:${pct}%"></div></div>`;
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
  document.getElementById('drawer').hidden = true;
  document.getElementById('drawer-backdrop').hidden = true;
}

/** Disables a button while an async action runs, and reports errors as toasts. */
export async function withBusy(button, action) {
  if (button) button.disabled = true;
  try {
    return await action();
  } catch (error) {
    toast(error.message, 'error');
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}
