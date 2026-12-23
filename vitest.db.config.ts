import { defineConfig } from 'vitest/config';

/** Tests that need a real database: `npm run test:db` starts a throwaway Postgres for them (tests/db/postgres.ts). */
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    globalSetup: ['tests/db/postgres.ts'],
    setupFiles: ['tests/db/database.setup.ts', 'tests/profile.setup.ts'],
    env: { COLD_EMAIL_NO_DOTENV: '1', LOG_LEVEL: 'silent', MAILBOX_CHECKS: 'false', SENDER_NAME: 'Asha Rao' },
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
