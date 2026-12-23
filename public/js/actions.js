import { api } from './api.js';
import { toast } from './ui.js';

/** Starts (or queues) a background job and tells the app shell to start following it. */
export async function startJob(body) {
  const job = await api.startJob(body);
  announceJob(job);
  return job;
}

/** Tells the app shell to follow a job another request started (adding a company). */
export function startedJob(job) {
  window.dispatchEvent(new CustomEvent('job:started', { detail: job }));
  return job;
}

function announceJob(job) {
  if (job.status === 'queued') {
    toast(`Queued: ${job.label}${job.waitingFor?.length ? `, after ${job.waitingFor.join(', ')}` : ''}`, 'success');
  } else {
    toast(`Started: ${job.label}`, 'success');
  }
  startedJob(job);
}

export const discoverCity = (city) => startJob({ type: 'discover', city });
/** The usual search plus the map listings, this once. */
export const searchMapsIn = (city) => startJob({ type: 'discover', city, maps: true });
export const scoreCity = (city, limit) => startJob({ type: 'enrich', city, limit });
export const rescoreCompany = (companyId) => startJob({ type: 'enrich', companyId, force: true });
export const writeLines = (options = {}) => startJob({ type: 'personalize', ...options });
export const findContacts = (options = {}) => startJob({ type: 'contacts', ...options });
