import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import type { TestProject } from 'vitest/node';
import { PrismaClient } from '../../src/generated/prisma/client.js';

// The database tests (npm run test:db) run against a Postgres of their own: started here from the installed
// tools in a temporary folder, migrated once, copied for each test file, and thrown away. They never use
// DATABASE_URL, and nothing has to be running.
//
// TEST_POSTGRES_URL=postgresql://user@127.0.0.1:5432 uses a server that is already running on this computer
// instead, which starts faster: it keeps the migrated database for the next run.

declare module 'vitest' {
  interface ProvidedContext {
    /** The server, without a database name, and the migrated, empty database that each test file gets a copy of. */
    postgres: { url: string; template: string };
  }
}

const exe = (name: string) => (process.platform === 'win32' ? `${name}.exe` : name);

/** Where Postgres' programs are: on the PATH, or where its installers put them (the newest version). */
function postgresFolder(): string {
  const roots = process.platform === 'win32' ? ['C:/Program Files/PostgreSQL'] : ['/usr/lib/postgresql', '/opt/homebrew/opt', '/usr/local/opt', '/Library/PostgreSQL'];
  const installed = roots
    .filter((root) => existsSync(root))
    .flatMap((root) => readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((version) => join(root, version, 'bin')));
  const folder = [...(process.env.PATH ?? '').split(delimiter).filter(Boolean), ...installed].find((dir) => ['initdb', 'pg_ctl'].every((name) => existsSync(join(dir, exe(name)))));
  if (!folder) throw new Error('The database tests start a Postgres of their own, so install PostgreSQL first (it needn’t be running).');
  return folder;
}

/** Runs a program to its end. Its output isn't piped: on Windows the server would keep the pipe open. */
function run(program: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, ...env } });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${program} ${args[0]} ended with code ${code}`))));
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/** One connection to a database of the server, for as long as `work` takes. */
export async function onServer<T>(url: string, work: (db: PrismaClient) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `${url}/postgres`, max: 1 }) });
  try {
    return await work(db);
  } finally {
    await db.$disconnect();
  }
}

/** Another name whenever a migration changes, so a kept database is never out of date. */
function templateName(): string {
  const hash = createHash('sha1');
  const migrations = readdirSync('prisma/migrations').map((name) => join('prisma/migrations', name, 'migration.sql'));
  for (const file of migrations.filter((path) => existsSync(path)).sort()) hash.update(readFileSync(file));
  return `migrated_${hash.digest('hex').slice(0, 12)}`;
}

/** Creates the empty database with every migration, unless an earlier run left it there. */
async function prepareTemplate(url: string): Promise<string> {
  const template = templateName();
  const ready = await onServer(url, (db) => db.$queryRaw<unknown[]>`SELECT 1 FROM pg_database WHERE datname = ${template} AND datistemplate`);
  if (ready.length === 0) {
    await run(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { DATABASE_URL: `${url}/${template}` });
    await onServer(url, (db) => db.$executeRawUnsafe(`ALTER DATABASE "${template}" IS_TEMPLATE true`));
  }
  return template;
}

/** Starts a server in a temporary folder; `stop` ends it and deletes the folder. */
async function startServer(): Promise<{ url: string; stop: () => Promise<void> }> {
  const bin = postgresFolder();
  const folder = await mkdtemp(join(tmpdir(), 'cold-email-tests-'));
  const data = join(folder, 'data');
  const logFile = join(folder, 'postgres.log');
  const port = await freePort();
  const stop = async () => {
    await run(join(bin, exe('pg_ctl')), ['stop', '-D', data, '-m', 'immediate']).catch(() => undefined);
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  try {
    await run(join(bin, exe('initdb')), ['-D', data, '-U', 'tests', '-A', 'trust', '-E', 'UTF8', '--locale=C', '--no-sync', '--no-instructions']);
    // Thrown away afterwards, so nothing has to survive a power cut.
    const settings = { listen_addresses: '127.0.0.1', port, unix_socket_directories: '', max_connections: 300, fsync: 'off', synchronous_commit: 'off', full_page_writes: 'off' };
    await appendFile(join(data, 'postgresql.conf'), `\n${Object.entries(settings).map(([key, value]) => `${key} = '${value}'`).join('\n')}\n`);
    await run(join(bin, exe('pg_ctl')), ['start', '-D', data, '-l', logFile, '-w']);
  } catch (error) {
    const log = await readFile(logFile, 'utf8').catch(() => '');
    await stop();
    throw new Error(`Couldn't start the test database: ${(error as Error).message}\n${log.slice(-2000)}`);
  }
  return { url: `postgresql://tests@127.0.0.1:${port}`, stop };
}

/** A server you named: only on this computer, so tests can't reach a real database by mistake. */
function givenServer(raw: string): { url: string; stop: () => Promise<void> } {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('TEST_POSTGRES_URL must be a server on this computer.');
  return { url: `${url.protocol}//${url.username}${url.password ? `:${url.password}` : ''}@${url.host}`, stop: async () => undefined };
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const given = process.env.TEST_POSTGRES_URL;
  const { url, stop } = given ? givenServer(given) : await startServer();
  try {
    project.provide('postgres', { url, template: await prepareTemplate(url) });
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}
