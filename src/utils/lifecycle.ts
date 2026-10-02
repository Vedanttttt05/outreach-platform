import { CancelledError, UserError } from './errors.js';
import { logger } from './logger.js';

type ShutdownHook = () => unknown | Promise<unknown>;

const hooks: ShutdownHook[] = [];
let shutdownPromise: Promise<void> | undefined;

/** Registers cleanup (close DB, IMAP...) to run once on exit or SIGINT/SIGTERM, newest first. */
export function onShutdown(hook: ShutdownHook): void {
  hooks.push(hook);
}

export function shutdown(): Promise<void> {
  shutdownPromise ??= (async () => {
    for (const hook of [...hooks].reverse()) {
      try {
        await hook();
      } catch (err) {
        logger.warn({ err }, 'Shutdown hook failed');
      }
    }
  })();
  return shutdownPromise;
}

const abortController = new AbortController();

/** Aborted on SIGINT/SIGTERM; long waits (send delays) should pass it to sleep(). */
export const shutdownSignal = abortController.signal;

function handleSignal(signal: NodeJS.Signals): void {
  if (abortController.signal.aborted) {
    logger.warn(`Received ${signal} again, forcing exit`);
    process.exit(130);
  }
  logger.warn(`Received ${signal}, shutting down gracefully...`);
  abortController.abort();
  void shutdown().finally(() => process.exit(130));
}

/** Entry point for every CLI/job: consistent error reporting, exit codes and cleanup. */
export function runMain(main: () => Promise<void>): void {
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  main()
    .catch((error: unknown) => {
      if (error instanceof CancelledError) {
        logger.info('Cancelled');
        return;
      }
      if (error instanceof UserError) logger.error(error.message);
      else logger.error({ err: error }, 'Unexpected error');
      process.exitCode = 1;
    })
    .finally(() => shutdown());
}
