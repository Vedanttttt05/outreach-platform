import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { env } from '../config/env.js';
import { onOutboxNews } from '../services/outbox.js';
import { sendsHere, tendOutbox } from '../services/outboxWorker.js';
import { loadProfile } from '../services/profile.js';
import { sendWindow } from '../services/sendRules.js';
import { watchesOpenings } from '../services/watchlist.js';
import { keepAwake } from '../utils/awake.js';
import { sleep } from '../utils/delay.js';
import { errorMessage } from '../utils/errors.js';
import { onShutdown } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { registerApi } from './api.js';
import { Autopilot, fileAutopilotStore } from './autopilot.js';
import { fileJobStore, JobRunner } from './jobRunner.js';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));
/** Jobs running or queued when the server stops, offered to resume on the next start. */
const UNFINISHED_JOBS_FILE = fileURLToPath(new URL('../../data/jobs.json', import.meta.url));
/** The autopilot's switch and when it last did each step. */
const AUTOPILOT_FILE = fileURLToPath(new URL('../../data/autopilot.json', import.meta.url));
/** How long a stopping server waits for running jobs to finish their current step. */
const STOP_TIMEOUT_MS = 10_000;

/** The app: the web UI and its API. */
export async function buildApp(jobs: JobRunner, autopilot?: Autopilot): Promise<FastifyInstance> {
  // Errors are logged by the API's error handler with the app logger; request logs would be noise.
  const app = Fastify({ logger: false });
  await app.register(fastifyStatic, {
    root: PUBLIC_DIR,
    index: 'index.html',
    // The browser asks each time whether a page or script changed (a quick "not modified" when it didn't),
    // so an update shows on the next reload instead of the old copy it kept.
    cacheControl: false,
    setHeaders: (reply) => void reply.header('Cache-Control', 'no-cache'),
  });
  registerApi(app, jobs, { autopilot });
  return app;
}

/** The app with its real job runner and the autopilot, which runs while the server does. */
export async function startApp(host: string, port: number): Promise<void> {
  // The page says so when the database can't be reached; jobs read the profile again before they start.
  await loadProfile().catch((error: unknown) => logger.warn({ reason: errorMessage(error) }, "Couldn't read your profile yet"));
  const jobs = new JobRunner(fileJobStore(UNFINISHED_JOBS_FILE), keepAwake, loadProfile);
  const autopilot = new Autopilot({ jobs, store: fileAutopilotStore(AUTOPILOT_FILE), window: sendWindow, tasks: env.AUTOPILOT_TASKS, watchesOpenings });
  const app = await buildApp(jobs, autopilot);

  const stop = new AbortController();
  let tending = Promise.resolve();
  onShutdown(async () => {
    stop.abort();
    jobs.abortAll();
    // An email that's being sent right now gets the time to finish too.
    await Promise.all([jobs.waitForRunning(STOP_TIMEOUT_MS), Promise.race([tending, sleep(STOP_TIMEOUT_MS)])]);
    await app.close();
  });
  await app.listen({ host, port });
  void autopilot.run(stop.signal);
  onOutboxNews((message) => autopilot.note(message));
  if (sendsHere()) tending = tendOutbox(stop.signal);
}
