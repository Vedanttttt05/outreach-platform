import { existsSync } from 'node:fs';
import { z } from 'zod';
import { UserError } from '../utils/errors.js';

/** Settings given outside .env (they win over it). */
const GIVEN = new Set(Object.keys(process.env));

// Real environment variables always win over .env (loadEnvFile never overrides).
// COLD_EMAIL_NO_DOTENV: tests, which must not depend on (or use) your settings.
if (!process.env.COLD_EMAIL_NO_DOTENV && existsSync('.env')) process.loadEnvFile('.env');

/** Treat empty strings (e.g. `HUNTER_API_KEY=`) as "not set". */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(blankToUndefined, z.string().trim().optional());
const optionalInt = z.preprocess(blankToUndefined, z.coerce.number().int().optional());
const intWithDefault = (fallback: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().int().default(fallback));
const boolWithDefault = (fallback: boolean) =>
  z.preprocess(blankToUndefined, z.stringbool().default(fallback));

const isValidTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** What the autopilot can do: send follow-ups and approved emails, check the inbox, daily AI and contacts upkeep, weekly discovery. */
export const AUTOPILOT_TASKS = ['send', 'inbox', 'upkeep', 'discovery'] as const;
export type AutopilotTask = (typeof AUTOPILOT_TASKS)[number];

/** "Navi-Mumbai " and "navi mumbai" are the same place. */
export const placeKey = (name: string) => name.replace(/-/g, ' ').toLowerCase().trim().replace(/\s+/g, ' ');

const envSchema = z
  .object({
    DATABASE_URL: z
      .string({ error: 'DATABASE_URL is required' })
      .regex(/^postgres(ql)?:\/\//, 'must be a postgresql:// connection string'),

    // Mail settings are only required by commands that send or read mail (see requireMailConfig).
    GMAIL_USER: z.preprocess(blankToUndefined, z.email().optional()),
    // Google shows app passwords as "abcd efgh ijkl mnop"; spaces are not part of the password.
    GMAIL_APP_PASSWORD: optionalString.transform((v) => v?.replace(/\s+/g, '')),
    SENDER_NAME: optionalString,
    RESUME_PATH: optionalString,
    /** A resume for full-time job emails (companies you add and ask for a job); RESUME_PATH when not set. */
    JOB_RESUME_PATH: optionalString,
    /** When you graduate ("May 2027"), for job emails: {{graduation}} in templates/job-initial.md. */
    GRADUATION: optionalString,
    GITHUB_PROFILE_URL: z.preprocess(blankToUndefined, z.url().optional()),

    /** First emails a day to the companies found for you. */
    DAILY_LIMIT: intWithDefault(10).pipe(z.number().min(1)),
    /** Follow-ups a day, to all companies. Each gets up to two, so twice DAILY_LIMIT keeps them from piling up. */
    FOLLOWUP_DAILY_LIMIT: intWithDefault(20).pipe(z.number().min(1)),
    /** First emails a day to companies you added yourself, on top of DAILY_LIMIT; they go out first. */
    PICKS_DAILY_LIMIT: intWithDefault(10).pipe(z.number().min(1)),
    /** Days without a reply before follow-up 1, and between follow-up 1 and 2. */
    FOLLOWUP_1_DAYS: intWithDefault(4).pipe(z.number().min(1)),
    FOLLOWUP_2_DAYS: intWithDefault(7).pipe(z.number().min(1)),
    MIN_DELAY_SEC: intWithDefault(120).pipe(z.number().min(0)),
    MAX_DELAY_SEC: intWithDefault(300).pipe(z.number().min(0)),
    DRY_RUN: boolWithDefault(true),
    /** Real emails only go out between these hours ("10-17": 10:00 to 17:00) in TIMEZONE. */
    SEND_HOURS: z
      .preprocess(blankToUndefined, z.string().trim().default('10-17'))
      .transform((value, ctx) => {
        const match = value.match(/^(\d{1,2})\s*-\s*(\d{1,2})$/);
        const [start, end] = match ? [Number(match[1]), Number(match[2])] : [NaN, NaN];
        if (!(start >= 0 && end <= 24 && start < end)) {
          ctx.addIssue({ code: 'custom', message: 'must be two hours like "10-17" (0-24, start before end)' });
          return z.NEVER;
        }
        return { start, end };
      }),
    /** Send on Saturdays and Sundays too. */
    SEND_WEEKENDS: boolWithDefault(false),
    /** Fewer emails a day in the first two weeks of real sending (see WARMUP_DAILY_LIMITS). */
    SEND_WARMUP: boolWithDefault(true),
    TIMEZONE: z
      .preprocess(blankToUndefined, z.string().default('Asia/Kolkata'))
      .refine(isValidTimeZone, 'must be a valid IANA time zone, e.g. Asia/Kolkata'),

    OLLAMA_URL: z.preprocess(blankToUndefined, z.url().default('http://localhost:11434')),
    OLLAMA_MODEL: z.preprocess(blankToUndefined, z.string().default('llama3.1:8b')),

    MIN_SCORE: intWithDefault(5),
    AUTO_APPROVE_MIN_SCORE: optionalInt,
    /**
     * Auto-approve only companies in these places (saved city, or the locality its listing states), comma-
     * separated: "Mumbai,Navi Mumbai,Panvel,Raigad". Empty: any city. Everything else waits in Review.
     */
    AUTO_APPROVE_CITIES: z
      .preprocess(blankToUndefined, z.string().default(''))
      .transform((value) => value.split(',').map(placeKey).filter(Boolean)),
    /**
     * Review and email shared inboxes too (info@, support@, sales@...). Off: a company is only emailed
     * through a named person, a founder's mailbox or its HR/careers mailbox.
     */
    SHARED_INBOXES: boolWithDefault(false),
    /**
     * Ask each company's mail server whether a mailbox exists before it is queued or emailed (nothing is
     * sent). Needs outgoing port 25; where that is blocked the checks simply come back "unknown".
     */
    MAILBOX_CHECKS: boolWithDefault(true),
    /**
     * Send first emails to mailboxes the mail server couldn't confirm too (it accepts any address, or won't
     * say). Off: a first email only goes to a mailbox its server confirmed. Until Dec 2026, 8 of 46
     * unconfirmed addresses bounced (17%) and none of 19 confirmed ones.
     */
    SEND_UNCONFIRMED: boolWithDefault(false),

    GEOAPIFY_API_KEY: optionalString,
    FOURSQUARE_API_KEY: optionalString,
    HUNTER_API_KEY: optionalString,
    HUNTER_MONTHLY_LIMIT: intWithDefault(25).pipe(z.number().min(0)),
    GITHUB_TOKEN: optionalString,

    /**
     * The autopilot tasks this computer runs. With a server doing the sending, the laptop sets
     * "upkeep,discovery" (it has the GPU for Ollama) and the server "send,inbox".
     */
    AUTOPILOT_TASKS: z
      .preprocess(blankToUndefined, z.string().default('all'))
      .transform((value, ctx): readonly AutopilotTask[] => {
        const names = value.toLowerCase().split(/[\s,]+/).filter(Boolean);
        if (names.length === 1 && names[0] === 'all') return AUTOPILOT_TASKS;
        if (names.length === 0 || names.some((name) => !AUTOPILOT_TASKS.includes(name as AutopilotTask))) {
          ctx.addIssue({ code: 'custom', message: `must be a comma-separated list of ${AUTOPILOT_TASKS.join(', ')} (or all)` });
          return z.NEVER;
        }
        return AUTOPILOT_TASKS.filter((task) => names.includes(task));
      }),

    /** Port for `npm run ui` (served on 127.0.0.1 only). */
    UI_PORT: intWithDefault(3000).pipe(z.number().min(1).max(65535)),

    LOG_LEVEL: z.preprocess(
      blankToUndefined,
      z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
    ),
  })
  .refine((e) => e.MIN_DELAY_SEC <= e.MAX_DELAY_SEC, {
    message: 'MIN_DELAY_SEC must be <= MAX_DELAY_SEC',
    path: ['MIN_DELAY_SEC'],
  });

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    // The logger depends on env, so report directly and stop before anything else runs.
    console.error(`Invalid environment configuration (check your .env):\n${details}`);
    process.exit(1);
  }
  return result.data;
}

const current = loadEnv();
export const env: Readonly<Env> = current;

/** The settings the Setup page can change. */
export type SetupSetting = 'GMAIL_USER' | 'GMAIL_APP_PASSWORD' | 'SENDER_NAME' | 'RESUME_PATH' | 'JOB_RESUME_PATH' | 'DRY_RUN';

/** Whether saving this setting in .env would have an effect (a real environment variable wins over it). */
export const isGivenOutside = (key: SetupSetting): boolean => GIVEN.has(key);

/**
 * The environment without what .env added, for starting another copy of the app: that one reads .env itself, and
 * would take settings passed on to it for ones given outside, which its Setup page can't change.
 */
export const givenEnvironment = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([key]) => GIVEN.has(key)));

/** Checks changed settings (throws when one isn't valid) and returns what makes them count, without a restart. */
export function checkSettings(values: Partial<Record<SetupSetting, string>>): () => void {
  const result = envSchema.safeParse({ ...process.env, ...values });
  if (!result.success) throw new UserError(result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  return () => {
    Object.assign(process.env, values);
    Object.assign(current, result.data);
  };
}

export interface MailConfig {
  user: string;
  appPassword: string;
  senderName: string;
  resumePath: string;
}

/** Mail credentials, validated on demand so non-mail commands work without them. */
export function requireMailConfig(): MailConfig {
  const missing = (['GMAIL_USER', 'GMAIL_APP_PASSWORD', 'SENDER_NAME', 'RESUME_PATH'] as const).filter(
    (key) => !env[key],
  );
  if (missing.length > 0) {
    throw new UserError(`Missing mail settings: ${missing.join(', ')}. Fill them in on the Setup page (or in .env).`);
  }
  return {
    user: env.GMAIL_USER!,
    appPassword: env.GMAIL_APP_PASSWORD!,
    senderName: env.SENDER_NAME!,
    resumePath: env.RESUME_PATH!,
  };
}
