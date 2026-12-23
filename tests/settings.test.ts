import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { checkSettings, env, requireMailConfig } from '../src/config/env.js';
import { buildApp } from '../src/server/app.js';
import { JobRunner } from '../src/server/jobRunner.js';
import { withSettings } from '../src/services/settings.js';

describe('withSettings', () => {
  it('changes only the settings given and keeps comments, order and line endings', () => {
    const source = '# mail\r\nGMAIL_USER=you@gmail.com\r\nSENDER_NAME=Your Name\r\n\r\n# keys\r\nHUNTER_API_KEY=abc\r\n';
    expect(withSettings(source, { SENDER_NAME: 'Asha Rao', RESUME_PATH: './data/resume.pdf' })).toBe(
      '# mail\r\nGMAIL_USER=you@gmail.com\r\nSENDER_NAME="Asha Rao"\r\n\r\n# keys\r\nHUNTER_API_KEY=abc\r\nRESUME_PATH=./data/resume.pdf\r\n',
    );
  });

  it('leaves commented lines and longer names alone, and drops a repeated setting', () => {
    expect(withSettings('#DRY_RUN=true\nDRY_RUN=true\nMY_DRY_RUN=1\nDRY_RUN=true\n', { DRY_RUN: 'false' })).toBe('#DRY_RUN=true\nDRY_RUN=false\nMY_DRY_RUN=1\n');
    expect(withSettings('', { DRY_RUN: 'true' })).toBe('DRY_RUN=true\n');
  });

  it.each(["Asha O'Brien Rao", 'Zoë #1 $HOME', 'a`b', 'back\\slash', 'A = B'])('reads back as written: %s', (name) => {
    expect(parseEnv(withSettings('A=1\n', { SENDER_NAME: name })).SENDER_NAME).toBe(name);
  });

  it('refuses what would add another line or end the quotes', () => {
    expect(() => withSettings('', { SENDER_NAME: 'x\nDRY_RUN=false' })).toThrow('line break');
    expect(() => withSettings('', { SENDER_NAME: 'x" y' })).toThrow('double quote');
  });
});

describe('checkSettings', () => {
  it('counts only once applied, and not at all when a value is wrong', () => {
    expect(() => checkSettings({ GMAIL_USER: 'nope' })).toThrow('GMAIL_USER');
    const apply = checkSettings({ GMAIL_USER: 'asha@gmail.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop', SENDER_NAME: 'Asha Rao', RESUME_PATH: './x.pdf' });
    expect(env.GMAIL_USER).toBeUndefined();
    apply();
    expect(requireMailConfig()).toEqual({ user: 'asha@gmail.com', appPassword: 'abcdefghijklmnop', senderName: 'Asha Rao', resumePath: './x.pdf' });
  });
});

describe('the settings routes', () => {
  it('answer only on this computer’s own address, and never write without a .env', async () => {
    const app = await buildApp(new JobRunner());
    const put = (host: string) => app.inject({ method: 'PUT', url: '/api/settings/name', headers: { host }, payload: { name: 'Asha' } });
    expect((await put('evil.example:3000')).json().error).toContain('http://localhost');
    for (const host of ['localhost:3000', '127.0.0.1:3000']) expect((await put(host)).json().error).toContain('without a .env');
    const text = await app.inject({ method: 'PUT', url: '/api/settings/resume', headers: { host: 'localhost', 'content-type': 'text/plain' }, payload: '%PDF-1.4' });
    expect(text.statusCode).toBe(400);
    await app.close();
  });
});
