import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';
import { onShutdown } from '../utils/lifecycle.js';

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});

onShutdown(() => prisma.$disconnect());

export * from '../generated/prisma/client.js';
