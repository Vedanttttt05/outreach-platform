import { parseArgs } from 'node:util';
import { loadProfile } from '../services/profile.js';
import { addWatches, checkWatchlist, watchesOpenings } from '../services/watchlist.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { isMainModule, runMain, shutdownSignal } from '../utils/lifecycle.js';

// The watchlist (the Openings page) from the command line: `npm run openings`.

const USAGE = `Usage:
  npm run openings                                       check every company you watch now
  npm run openings -- --add "acme.com jobs.lever.co/x"   put companies on the list (websites or job boards), then check them`;

if (isMainModule(import.meta.url)) {
  runMain(async () => {
    let values;
    try {
      ({ values } = parseArgs({ options: { add: { type: 'string' }, help: { type: 'boolean', short: 'h' } } }));
    } catch (error) {
      throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
    }
    if (values.help) {
      console.log(USAGE);
      return;
    }
    await loadProfile();
    if (!watchesOpenings()) throw new UserError("Your field doesn't look for openings.");
    if (values.add) {
      const { added, known, unread } = await addWatches(values.add);
      console.log(`Added ${added.length}: ${added.join(', ') || 'none'}.${known.length ? ` On the list already: ${known.join(', ')}.` : ''}${unread.length ? ` Not a link: ${unread.join(', ')}.` : ''}`);
    }
    const { checked, found } = await checkWatchlist({
      newOnly: Boolean(values.add),
      signal: shutdownSignal,
      onResult: ({ name, open, found: titles, problem }) => console.log(`${name}: ${problem ?? (open === null ? 'its openings can\'t be read' : `${open} open for you${titles.length ? `, new: ${titles.join('; ')}` : ''}`)}`),
    });
    console.log(`\nChecked ${checked} companies: ${found} new openings for you.`);
  });
}
