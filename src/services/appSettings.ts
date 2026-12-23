import { prisma } from '../db/client.js';
import { activeField } from './activeProfile.js';

// Settings kept in the database, so every computer running the app sees the same value.

const SENDING_PAUSED = 'sendingPaused';

/** Sending is paused (Outreach page): no email goes out from any computer. */
export async function sendingPaused(): Promise<boolean> {
  return (await prisma.appSetting.findUnique({ where: { key: SENDING_PAUSED } }))?.value === true;
}

const SEARCH_MAPS = 'searchMaps';

/**
 * Whether searches include the map sources (Field.targeting.maps): they list whoever has an office, mostly
 * agencies. Off or on, the companies they already found stay. In fields without the switch they're always searched.
 */
export async function searchMaps(): Promise<boolean> {
  const { targeting } = activeField();
  if (!targeting) return true;
  const stored = (await prisma.appSetting.findUnique({ where: { key: SEARCH_MAPS } }))?.value;
  return typeof stored === 'boolean' ? stored : targeting.maps.onByDefault;
}

export async function setSearchMaps(on: boolean): Promise<void> {
  await prisma.appSetting.upsert({ where: { key: SEARCH_MAPS }, create: { key: SEARCH_MAPS, value: on }, update: { value: on } });
}

export async function setSendingPaused(paused: boolean): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key: SENDING_PAUSED },
    create: { key: SENDING_PAUSED, value: paused },
    update: { value: paused },
  });
}
