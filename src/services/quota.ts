import { prisma } from '../db/client.js';

/** Calendar month used as the quota window, e.g. "2026-10". */
export const currentMonth = (now = new Date()): string => now.toISOString().slice(0, 7);

/**
 * Atomically counts one call against a monthly quota. Returns false (and counts nothing) when the
 * limit is already reached, so parallel workers can never overspend a free tier.
 */
export async function tryConsumeQuota(provider: string, monthlyLimit: number): Promise<boolean> {
  if (monthlyLimit <= 0) return false;
  const rows = await prisma.$queryRaw<Array<{ count: number }>>`
    INSERT INTO "ApiUsage" ("provider", "month", "count")
    VALUES (${provider}, ${currentMonth()}, 1)
    ON CONFLICT ("provider", "month")
    DO UPDATE SET "count" = "ApiUsage"."count" + 1
    WHERE "ApiUsage"."count" < ${monthlyLimit}
    RETURNING "count"`;
  return rows.length > 0;
}

export async function quotaUsed(provider: string): Promise<number> {
  const usage = await prisma.apiUsage.findUnique({ where: { provider_month: { provider, month: currentMonth() } } });
  return usage?.count ?? 0;
}
