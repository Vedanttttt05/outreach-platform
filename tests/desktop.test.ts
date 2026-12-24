import { afterEach, expect, it, vi } from 'vitest';
import { shortcutScript, startInBackground } from '../src/cli/desktop.js';

const spawn = vi.hoisted(() => vi.fn((_command: string, _args: string[], _options: { env?: NodeJS.ProcessEnv }) => ({ unref: () => {} })));
vi.mock('node:child_process', async (original) => ({ ...(await original<object>()), spawn }));

afterEach(() => vi.unstubAllEnvs());

it('makes shortcuts that start the UI without a console window, quoting paths', () => {
  const script = shortcutScript(true, 'C:\\Program Files\\nodejs\\node.exe', "D:\\it's here\\");
  expect(script).toContain('conhost.exe');
  expect(script).toContain(`'--headless "C:\\Program Files\\nodejs\\node.exe" --import tsx src/cli/desktop.ts start'`);
  expect(script).toContain('src/cli/desktop.ts open');
  expect(script).toContain("$link.WorkingDirectory = 'D:\\it''s here\\'");
  expect(shortcutScript(false)).toContain('Remove-Item -LiteralPath $p');
});

it('starts the UI without the settings that came from .env, or its Setup page would refuse to change them', () => {
  vi.stubEnv('RESUME_PATH', './from-dot-env.pdf'); // added after the start, as reading .env does
  startInBackground(3999);
  const env = spawn.mock.calls[0]?.[2].env;
  expect(env).toBeDefined();
  expect(env).not.toHaveProperty('RESUME_PATH');
  expect(env).toHaveProperty('COLD_EMAIL_NO_DOTENV', '1'); // really given outside: passed on
});
