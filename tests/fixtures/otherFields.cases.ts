import type { Confidence, EmailSource } from '../../src/generated/prisma/enums.js';

// What the other fields (design, marketing, finance, engineering, custom) are tested on. Their results in
// otherFields.golden.json come from the code as it was before software got its own company types, points and
// source order (commit bced758): they must never change because of software.

export const PEOPLE = {
  design: { field: 'design', role: 'UX design', jobTitle: 'UX designer', intro: 'a final-year design student' },
  marketing: { field: 'marketing', role: 'marketing', jobTitle: 'marketing executive', intro: 'a final-year BBA student' },
  finance: { field: 'finance', role: 'accounting', jobTitle: 'finance analyst', intro: 'a final-year B.Com student' },
  engineering: { field: 'engineering', role: 'mechanical engineering', jobTitle: 'design engineer', intro: 'a mechanical engineer' },
  custom: {
    field: 'custom', role: 'architecture', jobTitle: 'junior architect', intro: 'a fourth-year B.Arch student',
    custom: { name: 'architecture', siteWords: ['Residential design', 'Urban planning'], nameWords: ['architects', 'design associates'] },
  },
} as const;
export type OtherField = keyof typeof PEOPLE;

export const SITES: Record<string, string> = {
  design: 'We are a branding and packaging design studio for food brands. Figma, Photoshop.',
  interiors: 'Interior designers and modular kitchens. Offset printing and visiting cards.',
  marketing: 'We run SEO, Google Ads and influencer marketing for restaurants.',
  finance: 'Chartered accountants offering statutory audit, GST and income tax filing with Tally.',
  engineering: 'Sheet metal fabrication and CNC machining, designed in SolidWorks.',
  architecture: 'Residential design and urban planning since 2009.',
  agency: 'Our services: custom software development for our clients. Hire dedicated developers. Node.js and React Native.',
  startup: 'Payroll in minutes. Start your free trial. Backed by Accel. REST API docs, SaaS pricing from $29 per user.',
  courses: 'Courses with placement assistance. Next batch 21 Sep. Certification training, our trainers.',
  empty: '',
};

type Kind = 'good' | 'other' | 'unclear' | null;
interface Situation {
  careers?: string;
  contacts: Confidence[];
  verdict: Kind;
  relevant?: boolean;
  product?: string;
  signals?: { product: string[]; agency: string[]; namesCompany: boolean } | null;
  productCompany?: boolean;
  productName?: string | null;
  domain?: string | null;
  picked?: boolean;
  hiring?: boolean | null;
}
const AGENCY = { product: [], agency: ['services menu', 'client portfolio', 'asks for a quote', 'hires out developers'], namesCompany: true };
const PRODUCT = { product: ['pricing page', 'free trial or demo', 'investors'], agency: [], namesCompany: true };

export const SITUATIONS: Record<string, Situation> = {
  'named contact, agency site': { contacts: ['HIGH', 'LOW'], verdict: 'good', relevant: true, signals: AGENCY, hiring: true },
  'shared inbox, funded product site': { contacts: ['LOW'], verdict: 'good', relevant: true, product: 'Nova', signals: PRODUCT, hiring: true },
  'listed as a product company': { contacts: ['MEDIUM'], verdict: 'good', signals: PRODUCT, productCompany: true, productName: 'Nova' },
  'interns wanted, never checked': { careers: 'We hire interns and freshers. Backend engineer, full-stack intern.', contacts: ['LOW', 'LOW'], verdict: null, signals: null, hiring: true },
  'a different business': { contacts: ['HIGH'], verdict: 'other', signals: AGENCY },
  'unclear to the model': { contacts: [], verdict: 'unclear', signals: PRODUCT },
  'a large employer': { contacts: ['LOW'], verdict: 'good', relevant: true, domain: 'razorpay.com', signals: PRODUCT, hiring: true },
  'a large employer you added': { contacts: ['LOW'], verdict: 'other', domain: 'razorpay.com', picked: true },
  'an agency you added': { careers: 'Internship program', contacts: ['MEDIUM'], verdict: 'good', relevant: true, signals: AGENCY, picked: true, hiring: true },
};

/** Contacts of made-up companies: [lead, company, confidence, source, mailbox, score, extra]. */
export interface OrderCase {
  id: number;
  companyId: number;
  confidence: Confidence;
  emailSource: EmailSource;
  mailboxCheck: string | null;
  company: {
    score: number;
    hiring: boolean | null;
    productCompany: boolean;
    productName: string | null;
    pickedAt: Date | null;
    // Left over from a time in software: means nothing in the other fields.
    companyType: 'PRODUCT' | 'UNCLEAR' | 'OTHER' | 'AGENCY' | 'LARGE' | null;
    emailAnywayAt: Date | null;
  };
}
const row = (
  id: number, companyId: number, score: number, companyType: OrderCase['company']['companyType'],
  extra: Partial<Omit<OrderCase, 'company' | 'id' | 'companyId'>> & Partial<OrderCase['company']> = {},
): OrderCase => {
  const { confidence = 'HIGH', emailSource = 'SCRAPED_SITE', mailboxCheck = 'valid', hiring = null, productCompany = false, productName = null, pickedAt = null } = extra;
  return { id, companyId, confidence, emailSource, mailboxCheck, company: { score, hiring, productCompany, productName, pickedAt, companyType, emailAnywayAt: null } };
};

export const ORDER: OrderCase[] = [
  row(1, 1, 9, 'AGENCY'),
  row(2, 2, 5, 'PRODUCT', { productName: 'Nova' }),
  row(3, 3, 7, 'UNCLEAR', { hiring: true }),
  row(4, 4, 7, 'AGENCY', { hiring: true, productCompany: true }),
  row(5, 5, 7, 'PRODUCT', { productCompany: true, confidence: 'MEDIUM' }),
  row(6, 6, 7, 'OTHER', { confidence: 'LOW' }),
  row(7, 6, 7, 'OTHER', { confidence: 'MEDIUM', mailboxCheck: 'unknown' }),
  row(8, 7, 8, 'LARGE', { confidence: 'LOW' }),
  row(9, 8, 6, 'AGENCY', { pickedAt: new Date('2026-12-01T00:00:00Z'), confidence: 'LOW', mailboxCheck: null }),
  row(10, 9, 12, 'AGENCY', { mailboxCheck: 'catch_all' }),
  row(11, 10, 11, 'UNCLEAR', { mailboxCheck: 'invalid' }),
  row(12, 11, 10, 'AGENCY', { mailboxCheck: null }),
  row(13, 12, 8, 'PRODUCT', { emailSource: 'PATTERN_GUESS', confidence: 'LOW' }),
  row(14, 13, 8, null, { emailSource: 'MANUAL', confidence: 'LOW', mailboxCheck: 'unknown' }),
  row(15, 14, 15, 'AGENCY'),
];
/** Company 14 is already in touch. */
export const IN_TOUCH = new Set([14]);
