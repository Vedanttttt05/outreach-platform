import { expect, it } from 'vitest';
import { buildApp } from '../src/server/app.js';
import { JobRunner } from '../src/server/jobRunner.js';

it('has pages and scripts checked for updates on every load', async () => {
  const app = await buildApp(new JobRunner());
  for (const url of ['/', '/js/main.js', '/styles.css']) {
    const response = await app.inject(url);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-cache');
  }
  await app.close();
});
