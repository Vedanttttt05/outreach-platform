import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

/**
 * True when the module at `moduleUrl` is the process entry point (run as `tsx src/jobs/x.ts`),
 * so job modules can be both imported by the pipeline and executed directly.
 */
export function isMainModule(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const stripExt = (p: string) => p.replace(/\.[cm]?[jt]s$/i, '');
  const normalize = (p: string) => (process.platform === 'win32' ? stripExt(p).toLowerCase() : stripExt(p));
  return normalize(fileURLToPath(moduleUrl)) === normalize(resolve(entry));
}
