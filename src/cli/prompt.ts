import prompts, { type PromptObject } from 'prompts';
import { CancelledError } from '../utils/errors.js';

/** prompts() that throws CancelledError on Ctrl+C / Esc instead of returning partial answers. */
export function ask<T extends string>(questions: PromptObject<T> | Array<PromptObject<T>>) {
  return prompts(questions, {
    onCancel: () => {
      throw new CancelledError();
    },
  });
}

export async function confirm(message: string, initial = false): Promise<boolean> {
  const { ok } = await ask({ type: 'confirm', name: 'ok', message, initial });
  return ok === true;
}
