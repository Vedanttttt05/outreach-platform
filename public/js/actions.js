import { api } from './api.js';
import { toast } from './ui.js';

/** Starts (or queues) a background job and tells the app shell to start following it. */
export async function startJob(body) {
  const job = await api.startJob(body);
  if (job.status === 'queued') {
    toast(`Queued: ${job.label}${job.waitingFor?.length ? `, after ${job.waitingFor.join(', ')}` : ''}`, 'success');
  } else {
    toast(`Started: ${job.label}`, 'success');
  }
  window.dispatchEvent(new CustomEvent('job:started', { detail: job }));
  return job;
}

export const discoverCity = (city) => startJob({ type: 'discover', city });
export const scoreCity = (city, limit) => startJob({ type: 'enrich', city, limit });
export const rescoreCompany = (companyId) => startJob({ type: 'enrich', companyId, force: true });
export const writeLines = (options = {}) => startJob({ type: 'personalize', ...options });
export const findContacts = (options = {}) => startJob({ type: 'contacts', ...options });
