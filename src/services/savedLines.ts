import { prisma, type LeadStatus, type Prisma } from '../db/client.js';
import { lineInSentenceCase } from './personalizer.js';

/** The app's own lines. One you edited (MANUAL) or imported (CSV) is yours, and stays word for word. */
const WRITTEN_BY_THE_APP = { lineSource: { in: ['OLLAMA', 'FALLBACK'] } } satisfies Prisma.LeadWhereInput;

/**
 * Opening lines saved before new ones went in normal sentence case (see sentenceCase.ts), for contacts with one of these
 * statuses. Changes capital letters only, and never a line you edited. Returns the lines that changed.
 */
export async function fixSavedLines(statuses: readonly LeadStatus[]): Promise<Array<{ email: string; before: string; after: string }>> {
  const leads = await prisma.lead.findMany({
    where: { ...WRITTEN_BY_THE_APP, status: { in: [...statuses] }, personalizedLine: { not: null }, companyId: { not: null } },
    select: { id: true, email: true, personalizedLine: true, company: { select: { name: true } } },
    orderBy: { id: 'asc' },
  });
  const fixed: Array<{ email: string; before: string; after: string }> = [];
  for (const { id, email, personalizedLine: before, company } of leads) {
    if (before === null || company === null) continue;
    const after = lineInSentenceCase(before, company);
    if (after === before) continue;
    // Only while it's still that line: you may be editing it right now.
    const { count } = await prisma.lead.updateMany({ where: { ...WRITTEN_BY_THE_APP, id, personalizedLine: before }, data: { personalizedLine: after } });
    if (count > 0) fixed.push({ email, before, after });
  }
  return fixed;
}
