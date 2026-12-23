import { parseArgs } from 'node:util';
import { isRunning, openBrowser, uiUrl } from '../cli/desktop.js';
import { env } from '../config/env.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';
import { startApp } from './app.js';

/** Local tool: never reachable from the network. */
const HOST = '127.0.0.1';

const USAGE = `Usage:
  npm run ui                    start the web UI on http://localhost:${env.UI_PORT} (its autopilot runs while it does)
  npm run ui -- --port 3001     another port
  npm run ui -- --open          open it in the browser once it's up`;

function parseCli(): { port: number; open: boolean } | null {
  let values;
  try {
    ({ values } = parseArgs({ options: { port: { type: 'string' }, open: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }));
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
  if (values.help) return null;
  const port = values.port === undefined ? env.UI_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError(`--port must be between 1 and 65535 (got "${values.port}").`);
  return { port, open: values.open ?? false };
}

runMain(async () => {
  const options = parseCli();
  if (!options) {
    console.log(USAGE);
    return;
  }
  const url = uiUrl(options.port);
  if (await isRunning(options.port)) {
    logger.info(`The UI is already running at ${url} (in the background, or in another terminal).`);
    if (options.open) openBrowser(url);
    return;
  }
  await startApp(HOST, options.port);
  logger.info(`UI running at ${url}  (Ctrl+C to stop)`);
  if (options.open) openBrowser(url);
  // Keep the process alive until SIGINT/SIGTERM; runMain's handlers close the server.
  await new Promise(() => undefined);
});
