import { randomUUID } from 'node:crypto';
import { afterAll, inject } from 'vitest';
import { onServer } from './postgres.js';

// Runs before each test file, and before it imports the app: gives it an empty database of its own.

const { url, template } = inject('postgres');
const name = `test_${randomUUID().replaceAll('-', '')}`;
await onServer(url, (db) => db.$executeRawUnsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`));
process.env.DATABASE_URL = `${url}/${name}`;

afterAll(() => onServer(url, (db) => db.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`)));
