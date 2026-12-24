async function request(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

const query = (params) => {
  const clean = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return clean.length ? `?${new URLSearchParams(clean)}` : '';
};

export const api = {
  /** Who you are and what you look for (Setup page). */
  profile: () => request('GET', '/api/profile'),
  previewProfile: (profile) => request('POST', '/api/profile/preview', profile),
  /** { saved: false, cost } when it changes the field and wasn't confirmed. */
  saveProfile: (profile, confirmed) => request('PUT', '/api/profile', { profile, confirmed }),
  /** This computer's own settings: your name, Gmail, resume, and the steps still to do. */
  settings: () => request('GET', '/api/settings'),
  saveName: (name) => request('PUT', '/api/settings/name', { name }),
  /** Logs in to check it, then saves it. An empty password keeps the saved one. */
  connectGmail: (user, password) => request('PUT', '/api/settings/gmail', { user, password }),
  setLive: (live) => request('PUT', '/api/settings/sending', { live }),
  uploadResume: async (kind, file) => {
    const response = await fetch(`/api/settings/resume${query({ kind })}`, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: file });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Upload failed (${response.status})`);
    return data;
  },
  /** Who to email and the map sources' switch, in fields that tell their companies apart ({ available: false } elsewhere). */
  targeting: () => request('GET', '/api/targeting'),
  /** { whoToEmail: 'everyone' | 'product', searchMaps }, either of them. */
  setTargeting: (patch) => request('PATCH', '/api/targeting', patch),
  /** Your word on what a company is: 'PRODUCT', 'AGENCY', or null to take it back. */
  setCompanyType: (id, type) => request('PATCH', `/api/companies/${id}/type`, { type }),
  /** Email it although "Who to email" leaves its type out. */
  setEmailAnyway: (id, anyway) => request('PATCH', `/api/companies/${id}/email-anyway`, { anyway }),
  /** Your word that it's still open although its website says it has shut down; false takes it back. */
  setStillOpen: (id, open) => request('PATCH', `/api/companies/${id}/still-open`, { open }),
  openings: () => request('GET', '/api/openings'),
  /** Websites or job board links, as pasted ({ added, known, unread, job }). */
  watchCompanies: (text) => request('POST', '/api/openings/watch', { text }),
  unwatchCompany: (id) => request('DELETE', `/api/openings/watch/${id}`),
  /** 'applied', 'hidden', or null to take either back. */
  markOpening: (id, mark) => request('PATCH', `/api/openings/${id}`, { mark }),
  overview: () => request('GET', '/api/overview'),
  navCounts: () => request('GET', '/api/nav'),
  cities: () => request('GET', '/api/cities'),
  lookupCity: (q) => request('POST', '/api/cities/lookup', { query: q }),
  addCity: (q) => request('POST', '/api/cities', { query: q }),
  updateCity: (id, patch) => request('PATCH', `/api/cities/${id}`, patch),
  deleteCity: (id) => request('DELETE', `/api/cities/${id}`),
  companies: (params) => request('GET', `/api/companies${query(params)}`),
  company: (id) => request('GET', `/api/companies/${id}`),
  linkedin: (params) => request('GET', `/api/linkedin${query(params)}`),
  /** They wrote back on LinkedIn or called: starts the conversation, and no more emails go to that company. */
  startConversation: (id, channel) => request('POST', `/api/companies/${id}/conversation`, { channel }),
  conversations: () => request('GET', '/api/conversations'),
  /** { stage, notes, nextAt, answered }, any of them. */
  updateConversation: (id, patch) => request('PATCH', `/api/companies/${id}/conversation`, patch),
  setLinkedinContacted: (id, contacted) => request('PATCH', `/api/companies/${id}/linkedin`, { contacted }),
  setApplied: (id, applied) => request('PATCH', `/api/companies/${id}/applied`, { applied }),
  /** What the first email asks for: { pitch: 'job' | 'internship', role }. */
  setPitch: (id, pitch, role) => request('PATCH', `/api/companies/${id}/pitch`, { pitch, role }),
  /** What can be found out from a website, job post or email before adding the company. */
  lookupPick: (body) => request('POST', '/api/picks/lookup', body),
  /** Adds a company yourself; its site is read in the background ({ companyId, name, notes, job }). */
  addPick: (body) => request('POST', '/api/picks', body),
  reviewStatus: (city) => request('GET', `/api/review/status${query({ city })}`),
  leads: (params) => request('GET', `/api/leads${query(params)}`),
  updateLead: (id, patch) => request('PATCH', `/api/leads/${id}`, patch),
  approveAll: (minScore, city, sendableOnly) => request('POST', '/api/leads/approve-all', { minScore, city, sendableOnly }),
  previewLead: (id) => request('GET', `/api/leads/${id}/preview`),
  testSend: (id) => request('POST', `/api/leads/${id}/test-send`),
  outreachStatus: () => request('GET', '/api/outreach/status'),
  outreachLeads: (params) => request('GET', `/api/outreach/leads${query(params)}`),
  outreachEvents: () => request('GET', '/api/outreach/events'),
  outreachResults: () => request('GET', '/api/outreach/results'),
  markReplied: (id) => request('POST', `/api/outreach/leads/${id}/replied`),
  /** An email nobody knows about, or that failed: your answer. `answer` is 'sent' or 'resend'. */
  settleEmail: (id, answer) => request('POST', `/api/outreach/emails/${id}/${answer}`),
  /** After Gmail refused the login or a sending limit: not the pause of setSendingPaused, which is yours. */
  resumeSending: () => request('POST', '/api/outreach/resume'),
  // { running, queued, history, interrupted }; older servers sent less (or { current, history }).
  jobs: async () => {
    const data = await request('GET', '/api/jobs');
    return {
      running: data.running ?? (data.current ? [data.current] : []),
      queued: data.queued ?? [],
      history: data.history ?? [],
      interrupted: data.interrupted ?? [],
    };
  },
  job: (id) => request('GET', `/api/jobs/${id}`),
  startJob: (body) => request('POST', '/api/jobs', body),
  cancelJob: (id) => request('POST', `/api/jobs/${id}/cancel`),
  resumeInterrupted: () => request('POST', '/api/jobs/interrupted/resume'),
  dismissInterrupted: () => request('POST', '/api/jobs/interrupted/dismiss'),
  autopilot: () => request('GET', '/api/autopilot'),
  setAutopilot: (enabled) => request('PATCH', '/api/autopilot', { enabled }),
  setSendingPaused: (sendingPaused) => request('PATCH', '/api/autopilot', { sendingPaused }),
  /** Uploads a CSV of startups as it is; a discover job of the "list" source reads it. */
  importList: async (file, product) => {
    const response = await fetch(`/api/import/list${query({ name: file.name, product: product ? 'true' : '' })}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/csv' },
      body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Upload failed (${response.status})`);
    return data;
  },
};
