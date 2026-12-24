import { once } from 'node:events';
import { registerHooks } from 'node:module';

// One sending run in a process of its own (sending.ts starts it, and kills it halfway). It writes to the fake mail
// server only, and looks up no domain: the ones in the tests don't exist. It loads everything, then waits for its turn.

const DNS = `data:text/javascript,${encodeURIComponent(`
  export const mailDeliverability = async () => 'yes';
  export const hasMailServer = async () => true;
  export const mailHosts = async () => { throw new Error('The tests look up no mail servers'); };
`)}`;
registerHooks({ resolve: (name, context, next) => (name.endsWith('/utils/dns.js') ? { url: DNS, shortCircuit: true } : next(name, context)) });

const { useMailServer } = await import('./mailServer.js');
useMailServer(JSON.parse(process.env.MAIL_PORTS!));
const { OUTBOX } = await import('../../src/config/sending.js');
Object.assign(OUTBOX, JSON.parse(process.env.OUTBOX!));
const { loadProfile } = await import('../../src/services/profile.js');
const { runOutreach } = await import('../../src/services/outreach.js');
await once(process, 'message');
await loadProfile();
const summary = await runOutreach();
process.send!(summary, () => process.exit(0));
