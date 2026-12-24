import { describe, expect, it } from 'vitest';
import { isMainBusiness } from '../src/services/mainBusiness.js';

const says = (topic: string, description: string | null, homepageText: string | null = null, name = 'Zentrova') => isMainBusiness(topic, { name, description, homepageText });

describe('isMainBusiness', () => {
  it.each([
    ['fintech', 'Zentrova is a fintech platform that helps families save.'],
    ['fintech', 'Fintech platform for invoices, taxes and credit. Our mission is simple.'],
    ['fintech', 'Zentrova - India’s first AI-powered fintech app for farmers'],
    ['fintech', 'Payments made easy. We are an Indian fintech startup from Pune.'],
    ['fintech', 'Zentrova is one of the leading fintech companies in India.'],
    ['fintech', 'As a fast-growing fintech company, we lend to small shops.'],
    ['fintech', 'We build fintech apps.'],
    ['fintech', 'Zentrova is a provider of fintech software.'],
    // How sources add a company's industry.
    ['fintech', 'Indian payments company. fintech'],
    ['fintech', 'Indian payments company. fintech; software'],
    ['stock market', 'AI-assisted stock-market research tools.'],
    ['podcast', 'We make podcasts for families.'],
    // Any field's work.
    ['packaging design', 'Zentrova is a packaging design studio in Mumbai, founded in 2012.'],
    ['SEO', 'Zentrova is a results-driven SEO agency, offering audits and content.'],
    ['statutory audit', 'A firm doing statutory audits since 1998.'],
    ['CNC machining', 'Zentrova is a CNC machining shop in Pune.'],
    ['interior design', 'Interior design for homes and cafes.'],
  ])('%s: "%s"', (topic, description) => {
    expect(says(topic, description)).toBe(true);
  });

  it.each([
    // Customers, not what it does itself.
    ['fintech', 'Zentrova is a cybersecurity company trusted by fintech, healthcare and retail brands.'],
    ['fintech', 'Cyber insurance for fintech startups.'],
    ['fintech', 'We help fintech companies grow.'],
    ['fintech', 'Fintech companies trust Zentrova with their data.'],
    ['fintech', 'A digital lending platform built for banks and fintech companies.'],
    ['fintech', 'Security software. Powering fintech teams since 2015.'],
    ['fintech', 'Leading IT partner in fintech.'],
    // One thing among others.
    ['fintech', 'Zentrova builds SaaS, fintech and e-commerce software.'],
    ['fintech', 'Fintech, healthcare and retail software.'],
    ['fintech', 'We build digital products — fintech platforms, shops, apps.'],
    ['fintech', 'Product studio in Pune. e-commerce; software; fintech; AI'],
    ['SEO', 'Web design, app development, SEO.'],
    ['SEO', 'SEO company, web design, hosting and app development in Delhi.'],
    ['SEO', 'Everything your shop needs. Invoicing. Websites. SEO.'],
    ['app development', 'We offer web and app development.'],
    // Said about the topic, or as a property.
    ['SEO', 'SEO is crucial for every business.'],
    ['SEO', 'Zentrova builds SEO-friendly websites.'],
    // Another word that contains it, and nothing at all.
    ['quant', 'Zentrova measures the quantity of everything.'],
    ['fintech', 'Payroll software for small shops.'],
    ['fintech', null],
  ])('not %s: "%s"', (topic, description) => {
    expect(says(topic, description)).toBe(false);
  });

  it("reads a homepage for what the company calls itself, not its menus, clients' logos or services", () => {
    expect(says('fintech', null, 'Home Pricing Login Save more. Zentrova is an Indian fintech startup that makes saving easy.')).toBe(true);
    expect(says('fintech', 'Cyber insurance and security.', 'Home Industries Fintech Healthcare Retail Blog Why fintech needs insurance Contact')).toBe(false);
    expect(says('fintech', null, '"We are a fintech startup and they helped us a lot." Asha, a customer')).toBe(false);
    expect(says('event management', null, 'Our services Branding We are a full-service branding agency. Event Management We are a full-service event management company.')).toBe(false);
  });

  it('knows the company by a name in any spelling, or by no name', () => {
    expect(isMainBusiness('OTT', { name: 'Zentrova Media Pvt. Ltd.', description: 'ZENTROVA-MEDIA is India’s Premium OTT service', homepageText: null })).toBe(true);
    expect(isMainBusiness('OTT', { description: 'India’s premium OTT service', homepageText: null })).toBe(true);
    expect(isMainBusiness('OTT', { name: '株式会社', description: null, homepageText: 'OTT' })).toBe(false);
  });
});
