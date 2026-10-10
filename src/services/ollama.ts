import { env } from '../config/env.js';
import { sleep } from '../utils/delay.js';
import { errorMessage } from '../utils/errors.js';
import { fetchJson } from '../utils/http.js';

/** Generous: while 32 sites are being read, this process can take a moment to handle the answer. */
const STATUS_TIMEOUT_MS = 5_000;
/** The first request loads the model into memory; an 8B model on a laptop CPU can take a minute or two. */
const GENERATE_TIMEOUT_MS = 180_000;

const endpoint = (path: string) => `${env.OLLAMA_URL.replace(/\/+$/, '')}${path}`;

export interface OllamaStatus {
  url: string;
  model: string;
  reachable: boolean;
  modelAvailable: boolean;
  /** Why opening lines will use the rule-based fallback, or null when Ollama is ready. */
  problem: string | null;
}

/** "llama3.1" is stored as "llama3.1:latest". */
const sameModel = (installed: string, wanted: string) => installed === wanted || installed === `${wanted}:latest`;

/** "fetch failed" hides the useful part (ECONNREFUSED...) in `cause`. */
function describeFailure(error: unknown): string {
  const code = (error as { cause?: { code?: string } } | undefined)?.cause?.code;
  return code ?? errorMessage(error);
}

/** Whether Ollama is running and has the configured model, checked quickly (3 s). */
export async function ollamaStatus(): Promise<OllamaStatus> {
  const base = { url: env.OLLAMA_URL, model: env.OLLAMA_MODEL };
  try {
    const { models } = await fetchJson<{ models: Array<{ name: string }> }>(
      endpoint('/api/tags'),
      { timeoutMs: STATUS_TIMEOUT_MS },
      { retries: 1 },
    );
    const modelAvailable = models.some((m) => sameModel(m.name, env.OLLAMA_MODEL));
    return {
      ...base,
      reachable: true,
      modelAvailable,
      problem: modelAvailable ? null : `Ollama is running but "${env.OLLAMA_MODEL}" isn't downloaded. Run: ollama pull ${env.OLLAMA_MODEL}`,
    };
  } catch (error) {
    return {
      ...base,
      reachable: false,
      modelAvailable: false,
      problem: `Ollama isn't reachable at ${env.OLLAMA_URL} (${describeFailure(error)}). Install it from https://ollama.com, then run: ollama pull ${env.OLLAMA_MODEL}`,
    };
  }
}

/** How long a job waits for Ollama to answer again before it stops, and how often it asks. */
export const OLLAMA_OUTAGE_WAIT_MS = 5 * 60_000;
const OLLAMA_RECHECK_MS = 15_000;

/**
 * Waits for Ollama to answer again (it restarts after an update, and drops requests when the GPU runs
 * out of memory). True once it does; false when it stays away for `maxWaitMs` or `signal` aborts.
 */
export async function waitForOllama(
  signal: AbortSignal,
  { maxWaitMs = OLLAMA_OUTAGE_WAIT_MS, recheckMs = OLLAMA_RECHECK_MS, isReady = async () => (await ollamaStatus()).problem === null } = {},
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    if (signal.aborted) return false;
    if (await isReady()) return true;
    if (Date.now() + recheckMs > deadline) return false;
    try {
      await sleep(recheckMs, signal);
    } catch {
      return false; // cancelled while waiting
    }
  }
}

export interface GenerateRequest {
  system: string;
  prompt: string;
  temperature?: number;
  /** Upper bound on generated tokens; a 25-word line needs about 40. */
  maxTokens?: number;
  /** "json", or a JSON schema the answer must follow (Ollama structured outputs). */
  format?: 'json' | Record<string, unknown>;
}

/** One non-streaming completion from the configured local model. */
export async function generate({ system, prompt, temperature = 0.4, maxTokens = 120, format }: GenerateRequest): Promise<string> {
  const data = await fetchJson<{ response?: string }>(
    endpoint('/api/generate'),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.OLLAMA_MODEL,
        system,
        prompt,
        stream: false,
        // Keep the model loaded between companies instead of reloading it each time.
        keep_alive: '15m',
        ...(format ? { format } : {}),
        options: { temperature, num_predict: maxTokens },
      }),
      timeoutMs: GENERATE_TIMEOUT_MS,
    },
    // A slow or failed generation falls back to the rule-based line; retrying would just double the wait.
    { retries: 0 },
  );
  return data.response ?? '';
}
