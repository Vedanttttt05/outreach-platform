import pino from 'pino';
import pretty from 'pino-pretty';
import { env } from '../config/env.js';

export const LOG_FILE = 'logs/app.log';

/**
 * Human-readable logs on stderr (keeps stdout clean for tables/CSV), JSON logs in logs/app.log.
 * Both streams are synchronous: these are short-lived CLI processes and must not lose
 * the last lines when they exit.
 */
export const logger = pino(
  { level: env.LOG_LEVEL, base: undefined },
  pino.multistream([
    {
      level: env.LOG_LEVEL,
      stream: pretty({
        colorize: true,
        translateTime: 'SYS:HH:MM:ss',
        ignore: 'module',
        messageFormat: '{if module}[{module}] {end}{msg}',
        singleLine: true,
        destination: 2,
        sync: true,
      }),
    },
    {
      level: env.LOG_LEVEL,
      stream: pino.destination({ dest: LOG_FILE, mkdir: true, sync: true }),
    },
  ]),
);

export const createLogger = (module: string) => logger.child({ module });
