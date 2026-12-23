import { afterEach, expect, it, vi } from 'vitest';
import { fetchJson, parseJson } from '../src/utils/http.js';

afterEach(() => vi.unstubAllGlobals());

it('reads JSON with raw control characters in strings', async () => {
  vi.stubGlobal('fetch', async () => new Response('{"name": "Acme\tLabs\u0001", "quote": "a \\"b\\"\n"}'));
  expect(await fetchJson('https://example.test')).toEqual({ name: 'Acme\tLabs\u0001', quote: 'a "b"\n' });
});

it('still rejects what is not JSON', () => {
  expect(() => parseJson('<html>')).toThrow(SyntaxError);
  expect(() => parseJson('{"a": "b\u0001",}')).toThrow(SyntaxError);
});
