import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer auto-loads .env; use Node's built-in loader (never overrides real env vars).
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Fallback keeps `prisma generate` working (e.g. on postinstall) before .env exists.
    url: process.env.DATABASE_URL ?? 'postgresql://localhost:5432/cold_email',
  },
});
