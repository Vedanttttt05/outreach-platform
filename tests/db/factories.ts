import { prisma, type Company, type Lead, type Prisma } from '../../src/db/client.js';

// Made-up companies and contacts for the database tests.

let count = 0;

/** A scored company (score 8, a product company) unless told otherwise. */
export function company(name: string, data: Partial<Prisma.CompanyUncheckedCreateInput> = {}): Promise<Company> {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return prisma.company.create({
    data: {
      name, normalizedName: slug, source: 'OVERTURE', domain: `${slug}.example`, website: `https://${slug}.example`,
      enrichedAt: new Date(), score: 8, fitScore: 6, companyType: 'PRODUCT', productName: name, homepageText: `${name} does things.`,
      ...data,
    },
  });
}

/** A named contact there, with a confirmed mailbox and an opening line: ready for auto-approve. */
export function contact(at: { id: number; domain: string | null }, data: Partial<Prisma.LeadUncheckedCreateInput> = {}): Promise<Lead> {
  return prisma.lead.create({
    data: {
      companyId: at.id, email: `asha${++count}@${at.domain}`, name: 'Asha Rao', confidence: 'HIGH', emailSource: 'SCRAPED_SITE',
      mailboxCheck: 'valid', mailboxCheckedAt: new Date(), status: 'NEW', personalizedLine: 'I saw that you make things.', lineSource: 'OLLAMA',
      ...data,
    },
  });
}

/** Everything the tests create, gone. */
export async function emptyDatabase(): Promise<void> {
  await prisma.$transaction([
    prisma.emailLog.deleteMany(), prisma.inboxEvent.deleteMany(), prisma.lead.deleteMany(),
    prisma.conversation.deleteMany(), prisma.company.deleteMany(), prisma.appSetting.deleteMany(), prisma.city.deleteMany(),
  ]);
}
