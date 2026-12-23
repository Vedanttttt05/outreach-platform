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
  approveAll: (minScore, city) => request('POST', '/api/leads/approve-all', { minScore, city }),
  previewLead: (id) => request('GET', `/api/leads/${id}/preview`),
  testSend: (id) => request('POST', `/api/leads/${id}/test-send`),
  outreachStatus: () => request('GET', '/api/outreach/status'),
  outreachLeads: (params) => request('GET', `/api/outreach/leads${query(params)}`),
  outreachEvents: () => request('GET', '/api/outreach/events'),
  outreachResults: () => request('GET', '/api/outreach/results'),
  markReplied: (id) => request('POST', `/api/outreach/leads/${id}/replied`),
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
