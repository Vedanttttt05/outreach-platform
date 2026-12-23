import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadProfile, changesField, fieldChangeCost, parseProfile, saveProfile } from '../services/profile.js';
import { activeField, profileSaved } from '../services/activeProfile.js';
import { errorMessage, UserError } from '../utils/errors.js';
import { runMain } from '../utils/lifecycle.js';
import { logger } from '../utils/logger.js';

const USAGE = `Usage:
  npm run profile                            who the emails say you are, and what you look for
  npm run profile -- --export <file.json>    save it to a file (a backup, or to edit by hand)
  npm run profile -- --import <file.json>    read it from a file

The Setup page of \`npm run ui\` edits the same thing, with a preview, and is where you change fields.`;

function parseCli() {
  try {
    return parseArgs({ options: { export: { type: 'string' }, import: { type: 'string' }, help: { type: 'boolean', short: 'h' } } }).values;
  } catch (error) {
    throw new UserError(`${errorMessage(error)}\n\n${USAGE}`);
  }
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Can't read ${file}: ${errorMessage(error)}`);
  }
}

runMain(async () => {
  const options = parseCli();
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const current = await loadProfile();
  if (options.import) {
    const next = parseProfile(await readJson(options.import));
    const cost = changesField(next) ? await fieldChangeCost() : null;
    if (cost && cost.scored + cost.approved > 0) {
      throw new UserError('This changes your field, which starts scoring over. Do that on the Setup page, which stops running jobs first.');
    }
    await saveProfile(next);
    logger.info(`Saved: ${next.role} (${activeField().label}).`);
    return;
  }
  if (!profileSaved()) {
    logger.info('Nothing saved yet: fill in the Setup page of `npm run ui`.');
    return;
  }
  const json = `${JSON.stringify(current, null, 2)}\n`;
  if (options.export) {
    await writeFile(options.export, json);
    logger.info(`Written to ${options.export}.`);
  } else console.log(json);
});
