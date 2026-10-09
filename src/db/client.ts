import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { onShutdown } from '../utils/lifecycle.js';

/**
 * node-postgres treats sslmode=prefer/require/verify-ca as verify-full and prints a deprecation
 * warning on every run. Hosted Postgres URLs (Neon, Supabase...) ship with sslmode=require, so
 * spell out the behavior the driver already applies. Only the driver sees this; the Prisma CLI
 * keeps reading DATABASE_URL unchanged.
 */
export function driverConnectionString(url: string): string {
  return url.replace(/([?&]sslmode=)(?:prefer|require|verify-ca)(?=&|#|$)/i, '$1verify-full');
}

export const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: driverConnectionString(env.DATABASE_URL),
    // Jobs run side by side (scoring 32 sites at once while the AI check and the UI also query).
    max: 20,
    // TCP keep-alives stop routers and proxies from silently dropping a connection between queries.
    keepAlive: true,
  }),
});

onShutdown(() => prisma.$disconnect());

export * from '../generated/prisma/client.js';
