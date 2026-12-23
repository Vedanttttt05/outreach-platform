import { spawn, type ChildProcess } from 'node:child_process';
import { createLogger } from './logger.js';

const log = createLogger('awake');

/**
 * Asks Windows not to sleep, then waits for its input to close. Windows ties the request to the thread that
 * made it, so it ends with the helper, even if this app is killed.
 */
const HOLD_AWAKE = `
$api = Add-Type -Name Power -Namespace Native -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if ($api::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }
[void][Console]::In.ReadToEnd()
`;

let helper: ChildProcess | null = null;

/** Keeps Windows awake while background jobs run (the screen may still turn off). Does nothing elsewhere. */
export function keepAwake(on: boolean): void {
  if (process.platform !== 'win32') return;
  if (!on) {
    helper?.stdin?.end();
    helper = null;
    return;
  }
  if (helper) return;
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', HOLD_AWAKE], {
    windowsHide: true,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  const failed = () => {
    if (helper !== child) return;
    helper = null;
    log.warn("Couldn't ask Windows to stay awake");
  };
  child.on('error', failed).on('exit', failed);
  child.stdin.on('error', () => undefined);
  child.unref();
  helper = child;
}
