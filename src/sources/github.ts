import {
  EDUCATION_DOMAIN_REGEX,
  GITHUB_NON_COMPANY_DESCRIPTION_REGEX,
  GITHUB_NON_COMPANY_LOGIN_REGEX,
  GITHUB_NON_COMPANY_NAME_REGEX,
} from '../config/keywords.js';
import type { City } from '../db/client.js';
import { cityTerms, textMentionsCity } from '../utils/cityMatch.js';
import { fetchJson, HttpError } from '../utils/http.js';
import { createLogger } from '../utils/logger.js';
import { normalizeWebsite } from '../utils/normalize.js';
import { RateLimiter } from '../utils/rateLimiter.js';
import type { CompanyInput, Source } from './types.js';

const log = createLogger('github');

const API_URL = 'https://api.github.com';
const PER_PAGE = 100;
/** The search API only exposes the first 1000 results of a query. */
const MAX_SEARCH_PAGES = 10;
const TOP_LANGUAGES = 5;

// Search API: 30 requests/minute with a token. Core API: 5000/hour.
const searchLimiter = new RateLimiter(2_100);
const coreLimiter = new RateLimiter(250);

interface SearchUsersResponse {
  total_count: number;
  items: Array<{ login: string }>;
}

export interface GitHubOrg {
  login: string;
  name: string | null;
  blog: string | null;
  description: string | null;
  location: string | null;
  email: string | null;
}

export interface GitHubRepo {
  language: string | null;
  fork: boolean;
}

/** Student clubs, colleges, communities, hackathon teams. */
export function looksLikeCommunityOrg(
  org: Pick<GitHubOrg, 'login' | 'name' | 'description'> & Partial<Pick<GitHubOrg, 'email' | 'blog'>>,
): boolean {
  const names = [org.login.replace(/[-_]+/g, ' '), org.name ?? ''].join(' ');
  return (
    GITHUB_NON_COMPANY_LOGIN_REGEX.test(org.login) ||
    GITHUB_NON_COMPANY_NAME_REGEX.test(names) ||
    GITHUB_NON_COMPANY_DESCRIPTION_REGEX.test(org.description ?? '') ||
    [org.email, org.blog].some((value) => value && EDUCATION_DOMAIN_REGEX.test(value))
  );
}

/** Most common primary languages across an org's own (non-fork) repos. */
export function topLanguages(repos: readonly GitHubRepo[], limit = TOP_LANGUAGES): string[] {
  const counts = new Map<string, number>();
  for (const repo of repos) {
    if (repo.fork || !repo.language) continue;
    counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([language]) => language);
}

/** Organizations whose profile location is the city, that have a website and don't look like clubs. */
export class GitHubSource implements Source {
  readonly name = 'github';
  readonly requirement = 'GITHUB_TOKEN';

  constructor(private readonly token: string | undefined) {}

  isEnabled(): boolean {
    return Boolean(this.token);
  }

  private async get<T>(path: string, limiter: RateLimiter): Promise<T> {
    await limiter.acquire('github');
    return fetchJson<T>(`${API_URL}${path}`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
  }

  private async searchOrgLogins(city: City): Promise<Set<string>> {
    const logins = new Set<string>();
    for (const term of cityTerms(city.name)) {
      const q = `type:org location:"${term}"`;
      for (let page = 1; page <= MAX_SEARCH_PAGES; page++) {
        const result = await this.get<SearchUsersResponse>(
          `/search/users?${new URLSearchParams({ q, per_page: String(PER_PAGE), page: String(page) })}`,
          searchLimiter,
        );
        for (const item of result.items) logins.add(item.login);
        if (page === 1 && result.total_count > PER_PAGE * MAX_SEARCH_PAGES) {
          log.warn({ term, total: result.total_count }, 'More orgs than the search API exposes; only the first 1000 are checked');
        }
        if (result.items.length < PER_PAGE) break;
      }
    }
    return logins;
  }

  async discover(city: City): Promise<CompanyInput[]> {
    const logins = await this.searchOrgLogins(city);
    const companies: CompanyInput[] = [];
    const skipped = { otherLocation: 0, noWebsite: 0, community: 0, error: 0 };

    let checked = 0;
    for (const login of logins) {
      if (++checked % 100 === 0) log.info(`Checked ${checked}/${logins.size} orgs...`);
      try {
        const org = await this.get<GitHubOrg>(`/orgs/${encodeURIComponent(login)}`, coreLimiter);
        // Search matches loosely; require the city as a whole word in the profile location.
        if (!org.location || !textMentionsCity(org.location, city.name)) {
          skipped.otherLocation++;
          continue;
        }
        if (!normalizeWebsite(org.blog)) {
          skipped.noWebsite++;
          continue;
        }
        if (looksLikeCommunityOrg(org)) {
          skipped.community++;
          continue;
        }
        const repos = await this.get<GitHubRepo[]>(
          `/orgs/${encodeURIComponent(login)}/repos?per_page=${PER_PAGE}&sort=pushed&type=public`,
          coreLimiter,
        );
        companies.push({
          name: org.name?.trim() || org.login,
          source: 'GITHUB',
          website: org.blog,
          description: org.description,
          githubOrg: org.login,
          techStack: topLanguages(repos),
          emails: org.email ? [org.email] : [],
        });
      } catch (error) {
        // Bad token or exhausted quota affects every remaining request: stop this source.
        if (error instanceof HttpError && [401, 403, 429].includes(error.status)) throw error;
        skipped.error++;
        log.warn({ login, reason: error instanceof Error ? error.message : String(error) }, 'Skipping org');
      }
    }

    log.info(
      { city: city.name, orgs: logins.size, kept: companies.length, skipped },
      `GitHub: ${companies.length}/${logins.size} orgs look like companies`,
    );
    return companies;
  }
}
