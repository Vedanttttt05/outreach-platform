import { expect, it } from 'vitest';
import { autoApproveProblem, inAutoApproveArea } from '../src/services/review.js';

it('approves people at their company automatically', () => {
  for (const [email, name] of [
    ['asha@acme.in', 'Asha Rao'],
    ['kabir@acme.in', 'Kabir'],
    ['founders@acme.in', null],
    ['rahul.verma@acme.in', 'Rahul Verma'],
    ['priya.patel@acme.in', 'Priya Patel'],
  ] as const) {
    expect(autoApproveProblem(email, name), email).toBeNull();
  }
});

it('leaves accounts, lists, companies and personal addresses for review', () => {
  for (const [email, name] of [
    ['renewals@acme.in', 'Renewals'],
    ['ttdemo@acme.in', 'Ttdemo'],
    ['niit@acme.in', 'NIIT Limited'],
    ['popular@acme.in', 'Popular Guides'],
    ['kmahesh@gmail.com', 'Kmahesh'],
    ['sales.india@acme.com', null],
    ['support@acme.com', 'Acme Support'],
  ] as const) {
    expect(autoApproveProblem(email, name), email).not.toBeNull();
  }
});

it('approves only companies near home, when places are set', () => {
  const home = ['mumbai', 'navi mumbai', 'panvel', 'raigad'];
  expect(inAutoApproveArea('Mumbai', 'Mumbai', home)).toBe(true);
  expect(inAutoApproveArea('Navi-Mumbai', null, home)).toBe(true);
  expect(inAutoApproveArea(null, 'Raigad', home)).toBe(true);
  expect(inAutoApproveArea('Pune', 'Pimpri-Chinchwad', home)).toBe(false);
  expect(inAutoApproveArea(null, null, home)).toBe(false);
  expect(inAutoApproveArea('Bengaluru', null, [])).toBe(true);
});
