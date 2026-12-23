import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // These need Postgres installed: npm run test:db.
    exclude: [...configDefaults.exclude, 'tests/db/**'],
    setupFiles: ['tests/profile.setup.ts'],
    // env.ts validates on import: give tests a valid config. Real env vars win over .env, so this is safe.
    env: {
      COLD_EMAIL_NO_DOTENV: '1',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
      LOG_LEVEL: 'silent',
      // Tests never talk to real mail servers.
      MAILBOX_CHECKS: 'false',
    },
  },
});
