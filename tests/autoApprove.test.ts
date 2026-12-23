import { expect, it } from 'vitest';
import { autoApproveProblem, inAutoApproveArea } from '../src/services/review.js';

it('approves people at their company automatically', () => {
  for (const [email, name] of [
    ['akash@cashfree.com', 'Akash Sinha'],
    ['sparsh@wingify.com', 'Sparsh'],
    ['founders@cardboard.ai', null],
    ['rohit.prakash@genvest.ai', 'Rohit Prakash'],
    ['arun.nair@vayavyalabs.com', 'Arun Nair'],
  ] as const) {
    expect(autoApproveProblem(email, name), email).toBeNull();
  }
});

it('leaves accounts, lists, companies and personal addresses for review', () => {
  for (const [email, name] of [
    ['renewals@eonesolutions.com', 'Renewals'],
    ['ttdemo@talentrackr.com', 'Ttdemo'],
    ['niit@agentgrow.io', 'NIIT Limited'],
    ['popular@gopareto.com', 'Popular Guides'],
    ['dpuneesh@gmail.com', 'Dpuneesh'],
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
