import { expect, it } from 'vitest';
import { shortcutScript } from '../src/cli/desktop.js';

it('makes shortcuts that start the UI without a console window, quoting paths', () => {
  const script = shortcutScript(true, 'C:\\Program Files\\nodejs\\node.exe', "D:\\it's here\\");
  expect(script).toContain('conhost.exe');
  expect(script).toContain(`'--headless "C:\\Program Files\\nodejs\\node.exe" --import tsx src/cli/desktop.ts start'`);
  expect(script).toContain('src/cli/desktop.ts open');
  expect(script).toContain("$link.WorkingDirectory = 'D:\\it''s here\\'");
  expect(shortcutScript(false)).toContain('Remove-Item -LiteralPath $p');
});
