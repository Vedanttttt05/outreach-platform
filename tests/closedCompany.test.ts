import { describe, expect, it } from 'vitest';
import { closedNotice } from '../src/services/closedCompany.js';

/** What the homepage of "Acme" (acme.example) says about itself having shut down. */
const acme = (...texts: Array<string | null>) => closedNotice({ name: 'Acme Technologies Pvt Ltd', domain: 'acme.example', texts });

describe('a website that says its company has shut down', () => {
  it.each([
    'Acme has shut down.',
    'Acme has now officially shut down.',
    'Acme Technologies is shutting down on 31 March 2026.',
    'Acme.example has been discontinued.',
    'We have shut down.',
    'We’re shutting down Acme on 31 March.',
    'We are winding down our operations at the end of June.',
    'We Shutdown on September 30, 2026.',
    'We have closed our doors after 12 wonderful years.',
    'Acme has closed.',
    'Acme has permanently closed.',
    'Acme is no longer in business.',
    'Acme is no longer operating.',
    'Acme ceased operations in 2024.',
    'The company has ceased trading and is in liquidation.',
    'The company went into administration on 4 May.',
    'We’ve made the difficult decision to close Acme.',
    'We have decided to shut down the company.',
    'We had to wind down due to a lack of funding.',
    'Our journey came to an end in 2023.',
    'Acme’s incredible journey has come to an end.',
    'This service has been discontinued.',
    'This domain is no longer in active service.',
    'Our platform was sunset in January 2025 and all accounts were deleted.',
    'This website is no longer available.',
  ])('%s', (sentence) => {
    expect(acme(sentence)).toBe(sentence);
    // Wherever it is among the rest of the page.
    expect(acme('Acme | Home', null, `Welcome to Acme. Thank you all! ${sentence} Contact us for your data.`)).toBe(sentence);
  });

  it('is quoted in its own words, from where it talks about the company, and not too long', () => {
    expect(acme('Home Blog After much thought, we have decided to shut down the company. Thank you!')).toBe('we have decided to shut down the company.');
    expect(acme('It is with a heavy heart that we announce the closure of Acme. Thank you!')).toBe('the closure of Acme.');
    expect(acme('We regret to inform you of the winding up of our business.')).toBe('the winding up of our business.');
    expect(acme('Acme Sad news Acme has shut down Read our farewell and what happens to your data')).toBe('Acme has shut down Read our farewell and what happens to your data');
    expect(acme(`Dear customers, we have closed our doors for good, ${'and thank everybody who helped us on the way '.repeat(6)}.`)).toMatch(/^we have closed our doors for good, and thank .{80,}\w…$/);
  });

  it('is found however the site writes its name', () => {
    expect(closedNotice({ name: 'Shelf Wise Labs', domain: 'shelfwise.example', texts: ['Shelfwise has shut down.'] })).toBe('Shelfwise has shut down.');
    expect(closedNotice({ name: 'Zentrova', domain: null, texts: ['ZENTROVA HAS SHUT DOWN'] })).toBe('ZENTROVA HAS SHUT DOWN');
    expect(closedNotice({ name: 'Zentrova', domain: null, texts: [undefined, null, ''] })).toBeNull();
  });
});

describe('a website that says something else is closed', () => {
  it.each([
    // Applications, admissions, tickets.
    'Applications closed.',
    'Applications are now closed for the 2026 batch.',
    'Our internship applications have closed.',
    'Admissions are closed. Acme will open them again in May.',
    'Registrations closed on 5 May.',
    'We have closed applications for this role.',
    'This position has been closed.',
    // Hours and holidays.
    'We are closed on Sundays.',
    'Acme is closed on Sundays and public holidays.',
    'Acme is closed.',
    'We are now closed. Opens at 9 am.',
    'Monday to Friday 10 to 6, Saturday and Sunday closed.',
    'Our office will be closed for Diwali until 5 November.',
    'We are shut down for Christmas, back on 2 January.',
    'Our store is temporarily closed.',
    'Our website is shut down for maintenance.',
    'Our service is closed down until Monday.',
    // A part of it, or what it does.
    'Acme has closed its Series A round.',
    'Acme has closed 40 enterprise deals.',
    'We closed our seed round in 2025.',
    'We have shut down our Pune office.',
    'Our Pune office has shut down.',
    'We have discontinued version 2 of our API.',
    'Acme Classic has been discontinued.',
    'We are in closed beta.',
    'Acme closes the gap between sales and support.',
    'We shut down idle servers for you.',
    'We shut down phishing sites within hours.',
    'Acme shuts down idle machines automatically.',
    'Our platform is shut down safely when the power fails.',
    'No more unexpected shutdowns.',
    'Closed-loop control for factories.',
    'We never close our doors to talent.',
    'Acme Lite is no longer available.',
    'Company registration, GST filing, closure of the company, trademarks.',
    'We handle the winding up of your business.',
    // Other people's companies.
    'When BigCloud shut down, its customers came to us.',
    'Nine in ten startups shut down in their first five years.',
    'BigCloud has shut down. Move to Acme today.',
    'BigCloud is shutting down: here is how to export your data.',
    'Our competitor has ceased operations.',
    'Many stores went out of business during the pandemic.',
    // It hasn't happened.
    'Acme works even when your computer is shut down.',
    'What happens to my data if Acme is shut down?',
    'Is Acme shutting down?',
    'Is Acme shutting down in 2026?',
    'Has Acme closed down? No, we are open.',
    'We are not shutting down.',
    'If we ever cease operations, you get your data back.',
    'We may suspend the service or cease operations at any time.',
    'Our journey started in 2015.',
    'The journey has come to an end for paper invoices.',
  ])('%s', (sentence) => {
    expect(acme(sentence)).toBeNull();
    expect(acme('Acme | Home', null, `Welcome to Acme. We make software for shops. ${sentence} Contact us today.`)).toBeNull();
  });

  it('or says it far down the page, where news and customers’ stories are', () => {
    expect(acme(`${'Acme helps shops keep their books in order. '.repeat(130)}We have shut down.`)).toBeNull();
  });
});
