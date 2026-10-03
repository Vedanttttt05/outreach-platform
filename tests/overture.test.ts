import { describe, expect, it } from 'vitest';
import { evaluateOverturePlace, type OverturePlace } from '../src/sources/overture.js';

const place = (overrides: Partial<OverturePlace>): OverturePlace => ({
  name: 'Skyscript Technologies',
  category: 'software_development',
  basicCategory: 'technical_service',
  websites: ['http://skyscript.net/'],
  emails: ['info@skyscript.net'],
  phones: ['+91 22 1234 5678', '+91 98765 43210'],
  street: 'Plot 5, Sector 30A',
  locality: 'Navi Mumbai',
  postcode: '400703',
  lat: 19.0771,
  lng: 72.9986,
  ...overrides,
});

describe('evaluateOverturePlace', () => {
  it('maps an IT-category place, preferring the real website over a social page', () => {
    expect(evaluateOverturePlace(place({ websites: ['https://www.facebook.com/skyscript', 'http://skyscript.net/'] }))).toEqual({
      company: {
        name: 'Skyscript Technologies',
        source: 'OVERTURE',
        website: 'http://skyscript.net/',
        emails: ['info@skyscript.net'],
        phone: '+91 22 1234 5678; +91 98765 43210',
        address: 'Plot 5, Sector 30A, Navi Mumbai, 400703',
        lat: 19.0771,
        lng: 72.9986,
        locality: 'Navi Mumbai',
      },
    });
  });

  it('keeps IT-category places whatever their name', () => {
    expect('company' in evaluateOverturePlace(place({ name: 'uKnowva', category: 'information_technology_company' }))).toBe(true);
  });

  it('keeps keyword-named offices outside the IT categories', () => {
    const result = evaluateOverturePlace(
      place({ name: 'Acme Infotech', category: 'professional_service', basicCategory: 'professional_service' }),
    );
    expect('company' in result).toBe(true);
  });

  it.each([
    [{ name: 'Shree Infotech', category: 'computer_store', basicCategory: 'electronics_store' }, 'category'],
    [{ name: 'Acme Infotech', category: 'computer_coaching', basicCategory: 'specialty_school' }, 'category'],
    [{ name: 'Sunrise Interiors', category: 'interior_design', basicCategory: 'home_service' }, 'category'],
    [{ name: 'Bombay Computers Laptop Repair', category: 'it_service_and_computer_repair' }, 'not a company'],
    [{ name: 'लोमा आयटी पार्क' }, 'no latin name'],
    [{ name: null }, 'no latin name'],
  ])('skips %o as %s', (overrides, reason) => {
    expect(evaluateOverturePlace(place(overrides))).toEqual({ skipped: reason });
  });
});
