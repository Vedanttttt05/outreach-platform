import { describe, expect, it } from 'vitest';
import { driverConnectionString } from '../src/db/client.js';

describe('driverConnectionString', () => {
  it('makes the verify-full behavior explicit for hosted-Postgres URLs', () => {
    expect(
      driverConnectionString('postgresql://u:p@ep-x-pooler.neon.tech/neondb?sslmode=require&channel_binding=require'),
    ).toBe('postgresql://u:p@ep-x-pooler.neon.tech/neondb?sslmode=verify-full&channel_binding=require');
    expect(driverConnectionString('postgresql://u:p@h/db?connect_timeout=5&sslmode=prefer')).toBe(
      'postgresql://u:p@h/db?connect_timeout=5&sslmode=verify-full',
    );
  });

  it('leaves other URLs untouched', () => {
    for (const url of [
      'postgresql://postgres:postgres@localhost:5432/cold_email',
      'postgresql://u:p@h/db?sslmode=disable',
      'postgresql://u:p@h/db?sslmode=verify-full',
      'postgresql://u:p@h/db?application_name=require',
    ]) {
      expect(driverConnectionString(url)).toBe(url);
    }
  });
});
