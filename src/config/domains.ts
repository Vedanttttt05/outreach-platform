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

/**
 * Domains whose addresses belong to all sorts of companies and people, so that two companies having one in common says
 * nothing about them (services/sameDomain.ts). Their subdomains count too.
 */
export const SHARED_EMAIL_DOMAINS: readonly string[] = [
  ...FREE_EMAIL_DOMAINS,
  // More mailbox providers, and the same ones in other countries.
  'yahoo.co.uk', 'yahoo.fr', 'yahoo.de', 'yahoo.it', 'yahoo.es', 'yahoo.ca', 'yahoo.com.au', 'yahoo.com.br', 'yahoo.com.sg', 'yahoo.co.id', 'yahoo.co.jp',
  'hotmail.co.uk', 'hotmail.fr', 'hotmail.de', 'hotmail.it', 'hotmail.es', 'hotmail.ca', 'outlook.fr', 'outlook.de', 'outlook.es',
  'live.co.uk', 'live.fr', 'live.nl', 'live.ca', 'live.com.au', 'mac.com', 'gmx.net', 'gmx.de', 'gmx.at', 'gmx.ch', 'web.de', 'pm.me',
  'tutanota.com', 'tuta.com', 'fastmail.com', 'hey.com', 'zoho.com', 'zoho.in', 'yandex.ru', 'mail.ru', 'qq.com', '163.com', '126.com', 'naver.com',
  // Internet providers.
  'vsnl.com', 'vsnl.net', 'vsnl.net.in', 'bsnl.in', 'bsnl.net.in', 'mtnl.net.in', 'sify.com', 'satyam.net.in', 'eth.net', 'hathway.net',
  'airtelmail.in', 'dataone.in', 'sancharnet.in', 'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net', 'cox.net',
  'btinternet.com', 'virginmedia.com', 'sky.com', 't-online.de', 'orange.fr', 'wanadoo.fr', 'free.fr', 'libero.it', 'bigpond.com',
  'optusnet.com.au', 'shaw.ca', 'rogers.com',
  // gmail.com misspelt in a listing.
  'gamil.com', 'gmial.com', 'gmai.com', 'gmail.co', 'gmail.in',
];

/** Second-level suffixes, so "mail.acme.co.in" is recognized as belonging to "acme". */
export const MULTI_PART_TLDS: readonly string[] = [
  'co.in', 'org.in', 'net.in', 'firm.in', 'gen.in', 'ind.in', 'ac.in', 'edu.in', 'gov.in', 'res.in',
  'co.uk', 'org.uk', 'com.au', 'net.au', 'com.sg', 'com.my', 'co.za', 'com.br', 'co.nz', 'com.mx',
];
