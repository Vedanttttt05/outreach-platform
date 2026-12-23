import { prisma } from '../db/client.js';

// Settings kept in the database, so every computer running the app sees the same value.

const SENDING_PAUSED = 'sendingPaused';

/** Sending is paused (Outreach page): no email goes out from any computer. */
export async function sendingPaused(): Promise<boolean> {
  return (await prisma.appSetting.findUnique({ where: { key: SENDING_PAUSED } }))?.value === true;
}

export async function setSendingPaused(paused: boolean): Promise<void> {
  await prisma.appSetting.upsert({
    where: { key: SENDING_PAUSED },
    create: { key: SENDING_PAUSED, value: paused },
    update: { value: paused },
  });
}
