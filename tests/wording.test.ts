import { describe, expect, it } from 'vitest';
import { article, jobNoun, linksLine, plural } from '../src/services/wording.js';

describe('article', () => {
  it.each(['a backend intern', 'an accounting internship', 'an HR executive', 'a UX designer', 'a UI design intern', 'an SEO intern', 'a university lecturer', 'an operations intern'])('%s', (expected) => {
    expect(article(expected.replace(/^an? /, ''))).toBe(expected);
  });
});

describe('jobNoun and plural', () => {
  it.each([
    ['backend engineer', 'engineer', 'engineers'],
    ['Marketing Executive', 'Marketing Executive', 'Marketing Executives'],
    ['head of design', 'head of design', 'heads of design'],
    ['company secretary', 'secretary', 'secretaries'],
  ])('%s', (title, noun, many) => {
    expect(jobNoun(title)).toBe(noun);
    expect(plural(noun)).toBe(many);
  });
});

describe('linksLine', () => {
  it('lists what you have, and always the resume', () => {
    expect(linksLine({})).toBe('My resume is attached.');
    expect(linksLine({ github: 'https://github.com/me' })).toBe('My GitHub is https://github.com/me and my resume is attached.');
    expect(linksLine({ portfolio: 'https://me.dev', linkedin: 'https://linkedin.com/in/me' })).toBe(
      'My portfolio is https://me.dev, my LinkedIn is https://linkedin.com/in/me, and my resume is attached.',
    );
  });
});
