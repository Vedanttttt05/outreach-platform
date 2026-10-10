import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { env } from '../config/env.js';
import { onShutdown, runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { registerApi } from './api.js';
import { fileJobStore, JobRunner } from './jobRunner.js';

const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));
/** Jobs running or queued when the server stops, offered to resume on the next start. */
const UNFINISHED_JOBS_FILE = fileURLToPath(new URL('../../data/jobs.json', import.meta.url));
/** Local tool: never reachable from the network. */
const HOST = '127.0.0.1';

export async function buildServer() {
  // Errors are logged by the API's error handler with the app logger; request logs would be noise.
  const app = Fastify({ logger: false });
  const jobs = new JobRunner(fileJobStore(UNFINISHED_JOBS_FILE));

  await app.register(fastifyStatic, { root: PUBLIC_DIR, index: 'index.html' });
  registerApi(app, jobs);

  onShutdown(async () => {
    jobs.abortAll();
    await app.close();
  });
  return app;
}

runMain(async () => {
  const app = await buildServer();
  await app.listen({ host: HOST, port: env.UI_PORT });
  logger.info(`UI running at http://localhost:${env.UI_PORT}  (Ctrl+C to stop)`);
  // Keep the process alive until SIGINT/SIGTERM; runMain's handlers close the server.
  await new Promise(() => undefined);
});
