import { execFile, spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { env, givenEnvironment } from '../config/env.js';
import { sleep } from '../utils/delay.js';
import { UserError } from '../utils/errors.js';
import { isMainModule, runMain } from '../utils/lifecycle.js';

// Running the web UI without a terminal: in the background, when you log in to Windows, and from a
// desktop shortcut. The UI's autopilot does the daily routine while it runs.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LOG_DIR = fileURLToPath(new URL('../../logs/', import.meta.url));
/** Output of a UI started in the background. */
const CONSOLE_LOG = fileURLToPath(new URL('../../logs/ui-console.log', import.meta.url));
/** How long `open` waits for a UI it started in the background. */
const START_TIMEOUT_MS = 60_000;

const run = promisify(execFile);

export const uiUrl = (port: number) => `http://localhost:${port}`;

/** Whether this app's UI answers on the port. */
export async function isRunning(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/jobs`, { signal: AbortSignal.timeout(2_000) });
    await res.body?.cancel();
    return res.status < 500;
  } catch {
    return false;
  }
}

/** Opens a URL in the default browser. */
export function openBrowser(url: string): void {
  const [command, args] =
    process.platform === 'win32' ? ['explorer.exe', [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(command as string, args as string[], { detached: true, stdio: 'ignore' })
    .on('error', () => console.log(`Open ${url} in your browser.`))
    .unref();
}

/** Starts the UI detached from this terminal: it keeps running after the terminal closes. */
export function startInBackground(port: number): void {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = openSync(CONSOLE_LOG, 'a');
  spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts', '--port', String(port)], {
    cwd: ROOT,
    env: givenEnvironment(),
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
  }).unref();
  closeSync(log);
}

/** Opens the UI in the browser, starting it in the background first if it isn't running. Returns what it did. */
async function openUi(port: number): Promise<string> {
  const wasRunning = await isRunning(port);
  if (!wasRunning) {
    startInBackground(port);
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!(await isRunning(port))) {
      if (Date.now() > deadline) throw new UserError(`The UI didn't start within ${START_TIMEOUT_MS / 1000} s; see ${CONSOLE_LOG} and logs/app.log.`);
      await sleep(500);
    }
  }
  openBrowser(uiUrl(port));
  return `${wasRunning ? 'Opened' : 'Started the UI in the background and opened'} ${uiUrl(port)}`;
}

// ─── Windows shortcuts ──────────────────────────────────────────────────────

interface Shortcut {
  /** A .NET special folder. */
  folder: 'Startup' | 'Desktop';
  action: 'start' | 'open';
  description: string;
}

const SHORTCUT_FILE = 'Cold Email.lnk';
const SHORTCUTS: readonly Shortcut[] = [
  { folder: 'Startup', action: 'start', description: 'Starts the cold-email UI and its autopilot when you log in' },
  { folder: 'Desktop', action: 'open', description: 'Opens the cold-email UI (starts it if needed)' },
];

/** A PowerShell single-quoted string. */
const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
const shortcutPath = ({ folder }: Shortcut) => `(Join-Path ([Environment]::GetFolderPath(${quote(folder)})) ${quote(SHORTCUT_FILE)})`;

/** PowerShell that creates (or removes) the shortcuts and prints their paths. */
export function shortcutScript(on: boolean, node = process.execPath, root = ROOT): string {
  const lines = SHORTCUTS.flatMap((shortcut) => {
    const path = shortcutPath(shortcut);
    if (!on) return [`$p = ${path}`, 'if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p; Write-Output $p }'];
    return [
      `$link = $shell.CreateShortcut(${path})`,
      // A headless console host: Node is a console program, and would open a window of its own.
      "$link.TargetPath = (Join-Path $env:SystemRoot 'System32\\conhost.exe')",
      `$link.Arguments = ${quote(`--headless "${node}" --import tsx src/cli/desktop.ts ${shortcut.action}`)}`,
      `$link.WorkingDirectory = ${quote(root)}`,
      `$link.Description = ${quote(shortcut.description)}`,
      '$link.Save()',
      `Write-Output ${path}`,
    ];
  });
  return ['$shell = New-Object -ComObject WScript.Shell', ...lines].join('\n');
}

async function runPowershell(script: string): Promise<string[]> {
  const { stdout } = await run('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    timeout: 60_000,
    windowsHide: true,
  });
  return stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** `autostart on | off | status`: the Startup and Desktop shortcuts. Returns what to tell the user. */
async function autostart(action: 'on' | 'off' | 'status'): Promise<string> {
  if (process.platform !== 'win32') {
    throw new UserError('Shortcuts are made on Windows only; elsewhere, start `npm run ui` from your login items.');
  }
  if (action === 'status') {
    const paths = await runPowershell(SHORTCUTS.map((s) => `$p = ${shortcutPath(s)}; if (Test-Path -LiteralPath $p) { Write-Output $p }`).join('\n'));
    return paths.length > 0 ? ['Autostart is on:', ...paths].join('\n') : 'Autostart is off. Turn it on with: npm run autostart -- on';
  }
  const touched = await runPowershell(shortcutScript(action === 'on'));
  if (action === 'on') {
    return [
      'The UI now starts in the background when you log in, and the desktop shortcut opens it:',
      ...touched.map((path) => `  ${path}`),
      'Run `npm run open` (or the shortcut) to start it now.',
    ].join('\n');
  }
  return touched.length > 0 ? ['Removed:', ...touched.map((path) => `  ${path}`)].join('\n') : 'There were no shortcuts to remove.';
}

// ─── CLI ────────────────────────────────────────────────────────────────────

const USAGE = `Usage:
  npm run open                 open the web UI, starting it in the background first if it isn't running
  npm run autostart -- on      start the UI (and its autopilot) when you log in to Windows, with a desktop shortcut
  npm run autostart -- off     remove both shortcuts
  npm run autostart            whether they exist`;

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const [command, action = 'status'] = process.argv.slice(2);
    if (command === 'open') console.log(await openUi(env.UI_PORT));
    else if (command === 'start') {
      if (!(await isRunning(env.UI_PORT))) startInBackground(env.UI_PORT);
    } else if (command === 'autostart' && (action === 'on' || action === 'off' || action === 'status')) console.log(await autostart(action));
    else throw new UserError(USAGE);
  });
}
