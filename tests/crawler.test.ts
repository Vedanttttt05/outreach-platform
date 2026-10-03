import { describe, expect, it } from 'vitest';
import { parsePage, pickPagesToCrawl } from '../src/services/crawler.js';
import { candidateDomains, pageMentionsCompany } from '../src/services/websiteResolver.js';

const cfEncode = (email: string, key = 0x2a) =>
  [key, ...[...email].map((ch) => ch.charCodeAt(0) ^ key)].map((n) => n.toString(16).padStart(2, '0')).join('');

const html = `<!doctype html><html><head>
  <title>Acme Infotech | Software Development</title>
  <meta name="description" content="Custom software and mobile apps from Navi Mumbai.">
  <script>var tracking = "noreply@tracker.io";</script>
</head><body>
  <nav><a href="/about-us">About</a><a href="/services">Services</a><a href="/careers">Careers</a>
    <a href="https://facebook.com/acme">Facebook</a><a href="/brochure.pdf">Brochure</a><a href="#top">Top</a></nav>
  <div><p>Phone: +91 22 4000 0000</p><p>info@acme.in</p></div>
  <a href="mailto:hr@acme.in?subject=Job">Write to HR</a>
  <span class="__cf_email__" data-cfemail="${cfEncode('rahul@acme.in')}">[email protected]</span>
  <a href="tel:+919876543210">Call</a>
  <footer>Contact<a href="/contact">Contact us</a></footer>
</body></html>`;

describe('parsePage', () => {
  const page = parsePage(html, 'https://acme.in/');

  it('reads title, description and visible text without scripts', () => {
    expect(page.title).toBe('Acme Infotech | Software Development');
    expect(page.description).toBe('Custom software and mobile apps from Navi Mumbai.');
    expect(page.text).not.toContain('tracking');
  });

  it('collects emails from mailto links, Cloudflare protection and text, without gluing neighbours', () => {
    expect(page.emails.sort()).toEqual(['hr@acme.in', 'info@acme.in', 'rahul@acme.in']);
  });

  it('collects phone numbers from tel: links and text', () => {
    expect(page.phones).toEqual(['+919876543210', '+91 22 4000 0000']);
  });

  it('resolves links against the page URL', () => {
    expect(page.links.map((l) => l.url)).toContain('https://acme.in/careers');
  });
});

describe('pickPagesToCrawl', () => {
  it('picks same-site pages by usefulness and skips assets, anchors and other sites', () => {
    const page = parsePage(html, 'https://www.acme.in/');
    expect(pickPagesToCrawl(page.links, 'https://www.acme.in/')).toEqual([
      { url: 'https://www.acme.in/careers', kind: 'careers' },
      { url: 'https://www.acme.in/services', kind: 'services' },
      { url: 'https://www.acme.in/about-us', kind: 'about' },
      { url: 'https://www.acme.in/contact', kind: 'contact' },
    ]);
  });

  it('respects the page limit', () => {
    const links = Array.from({ length: 10 }, (_, i) => ({ url: `https://acme.in/services/s${i}`, text: 'Service' }));
    expect(pickPagesToCrawl(links, 'https://acme.in/', 6)).toHaveLength(6);
  });
});

describe('websiteResolver', () => {
  it('tries the squashed name, and the first word for distinctive brands', () => {
    expect(candidateDomains('remiges technologies')).toEqual([
      'remigestechnologies.com',
      'remigestechnologies.in',
      'remigestechnologies.co.in',
      'remigestechnologies.tech',
      'remigestechnologies.io',
      'remiges.com',
      'remiges.in',
      'remiges.co.in',
      'remiges.tech',
      'remiges.io',
    ]);
    expect(candidateDomains('digital solutions')).toHaveLength(5); // "digital" alone is too generic
  });

  it('only accepts a guessed site that names the company', () => {
    expect(pageMentionsCompany('Welcome to Remiges Technologies Pvt Ltd', 'remiges technologies')).toBe(true);
    expect(pageMentionsCompany('This domain is for sale', 'remiges technologies')).toBe(false);
  });
});
