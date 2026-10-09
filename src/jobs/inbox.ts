import { checkInbox } from '../services/inbox.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';
import { renderTable } from '../utils/table.js';

// npm run inbox: record replies, out-of-office answers and bounces, and stop those leads' follow-ups.
// `npm run send` and `npm run followup` do this first anyway.

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    const summary = await checkInbox({ signal: shutdownSignal });
    console.log(`\n${renderTable([{ ...summary, mailbox: summary.mailbox || '(no emails waiting for an answer)' }])}`);
  });
}
