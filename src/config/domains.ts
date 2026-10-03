/**
 * Host lists used when turning raw "website" values into company websites/domains.
 * Hosts match themselves and their subdomains ("facebook.com" also covers "m.facebook.com").
 */

/**
 * Multi-tenant hosts where the URL path identifies the company (sites.google.com/view/acme).
 * The URL is kept as the website, but the host is never stored as the company's domain
 * (it would collide with every other company on the same host).
 */
export const SHARED_WEBSITE_HOSTS: readonly string[] = [
  'sites.google.com',
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'medium.com',
  'notion.so',
  'behance.net',
  'dribbble.com',
];

/** Social profiles, directories and link shorteners: not a company website, discarded. */
export const NON_WEBSITE_HOSTS: readonly string[] = [
  'facebook.com',
  'fb.com',
  'instagram.com',
  'linkedin.com',
  'twitter.com',
  'x.com',
  'youtube.com',
  'youtu.be',
  'wa.me',
  'whatsapp.com',
  't.me',
  'telegram.me',
  'linktr.ee',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  'g.page',
  'google.com',
  'business.site',
  'justdial.com',
  'indiamart.com',
  'tradeindia.com',
  'sulekha.com',
  'glassdoor.com',
  'glassdoor.co.in',
  'ambitionbox.com',
  'naukri.com',
  'indeed.com',
  'internshala.com',
  'crunchbase.com',
  'zaubacorp.com',
  'tofler.in',
  'clutch.co',
  'goodfirms.co',
  'yelp.com',
  'wikipedia.org',
  'wikidata.org',
  'play.google.com',
  'apps.apple.com',
];

export function hostMatches(host: string, list: readonly string[]): boolean {
  return list.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

/**
 * Personal mailbox providers. Small Indian companies often use a Gmail address, so these are
 * accepted from a company's contact page and from directory listings, but not from other pages.
 */
export const FREE_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.in', 'ymail.com', 'rocketmail.com',
  'hotmail.com', 'outlook.com', 'outlook.in', 'live.com', 'live.in', 'msn.com', 'rediffmail.com', 'rediff.com',
  'icloud.com', 'me.com', 'aol.com', 'protonmail.com', 'proton.me', 'zohomail.in', 'zohomail.com', 'gmx.com',
  'mail.com', 'yandex.com', 'inbox.com',
];

/** Second-level suffixes, so "mail.acme.co.in" is recognized as belonging to "acme". */
export const MULTI_PART_TLDS: readonly string[] = [
  'co.in', 'org.in', 'net.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'gov.in', 'res.in',
  'co.uk', 'org.uk', 'com.au', 'net.au', 'com.sg', 'com.my', 'co.za', 'com.br', 'co.nz', 'com.mx',
];
