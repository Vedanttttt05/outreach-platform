import { env } from '../config/env.js';
import { topLanguages, type GitHubRepo } from '../sources/github.js';
import { fetchJson, HttpError } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { EmailCandidate } from './emailExtractor.js';
import { tryConsumeQuota } from './quota.js';

const log = createLogger('contacts');

// ─── Hunter (optional, 25 free domain searches a month) ─────────────────────

interface HunterResponse {
  data?: {
    emails?: Array<{
      value: string;
      type?: 'personal' | 'generic';
      first_name?: string | null;
      last_name?: string | null;
      position?: string | null;
    }>;
  };
}

/** Hunter domain search, counted against HUNTER_MONTHLY_LIMIT. Returns [] when disabled or out of quota. */
export async function hunterContacts(domain: string): Promise<EmailCandidate[]> {
  if (!env.HUNTER_API_KEY) return [];
  if (!(await tryConsumeQuota('hunter', env.HUNTER_MONTHLY_LIMIT))) {
    log.info('Hunter monthly limit reached; skipping');
    return [];
  }
  const url = new URL('https://api.hunter.io/v2/domain-search');
  url.search = new URLSearchParams({ domain, limit: '10', api_key: env.HUNTER_API_KEY }).toString();
  try {
    const { data } = await fetchJson<HunterResponse>(url, { timeoutMs: 15_000 });
    return (data?.emails ?? []).map((e) => {
      const name = [e.first_name, e.last_name].filter(Boolean).join(' ').trim();
      return {
        email: e.value,
        source: 'HUNTER' as const,
        name: e.type === 'personal' && name ? name : null,
        role: e.position ?? null,
      };
    });
  } catch (error) {
    log.warn({ domain, reason: error instanceof HttpError ? `HTTP ${error.status}` : (error as Error).message }, 'Hunter lookup failed');
    return [];
  }
}

// ─── GitHub (optional, GITHUB_TOKEN) ────────────────────────────────────────

const githubLimiter = new RateLimiter(250);
const MAX_MEMBERS = 10;

interface GitHubUser {
  login: string;
  name: string | null;
  email: string | null;
}

async function github<T>(path: string): Promise<T> {
  await githubLimiter.acquire('github');
  return fetchJson<T>(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
}

/** Most used languages across the org's own repos (empty without GITHUB_TOKEN). */
export async function githubLanguages(org: string): Promise<string[]> {
  if (!env.GITHUB_TOKEN) return [];
  try {
    return topLanguages(await github<GitHubRepo[]>(`/orgs/${encodeURIComponent(org)}/repos?per_page=100&sort=pushed&type=public`));
  } catch (error) {
    log.debug({ org, reason: (error as Error).message }, 'GitHub repo lookup failed');
    return [];
  }
}

/** Public members of a company's GitHub org who show an email on their profile. */
export async function githubMemberContacts(org: string): Promise<EmailCandidate[]> {
  if (!env.GITHUB_TOKEN) return [];
  try {
    const members = await github<Array<{ login: string }>>(`/orgs/${encodeURIComponent(org)}/public_members?per_page=${MAX_MEMBERS}`);
    const contacts: EmailCandidate[] = [];
    for (const member of members.slice(0, MAX_MEMBERS)) {
      const user = await github<GitHubUser>(`/users/${encodeURIComponent(member.login)}`);
      if (user.email) contacts.push({ email: user.email, source: 'GITHUB_PROFILE', name: user.name ?? user.login });
    }
    return contacts;
  } catch (error) {
    log.debug({ org, reason: (error as Error).message }, 'GitHub member lookup failed');
    return [];
  }
}
