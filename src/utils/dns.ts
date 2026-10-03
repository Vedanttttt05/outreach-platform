import { promises as dns } from 'node:dns';

const MX_TIMEOUT_MS = 5_000;

/** Whether the domain accepts email at all; guessed addresses on domains without MX would just bounce. */
export async function hasMailServer(domain: string): Promise<boolean> {
  try {
    const records = await Promise.race([
      dns.resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('MX lookup timed out')), MX_TIMEOUT_MS)),
    ]);
    return records.some((record) => record.exchange && record.exchange !== '.');
  } catch {
    return false;
  }
}
