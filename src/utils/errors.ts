/**
 * An expected failure caused by user input or configuration (unknown city, missing file...).
 * Reported as a one-line message without a stack trace.
 */
export class UserError extends Error {
  override name = 'UserError';
}

/** The user cancelled an interactive prompt (Ctrl+C / Esc). */
export class CancelledError extends Error {
  override name = 'CancelledError';
  constructor() {
    super('Cancelled');
  }
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
