import { promises as dns } from 'node:dns';

const DNS_TIMEOUT_MS = 5_000;

/** Codes meaning the name definitely has no such record (as opposed to a lookup that failed). */
const NO_RECORD = new Set(['ENOTFOUND', 'ENODATA']);

function withTimeout<T>(lookup: Promise<T>): Promise<T> {
  return Promise.race([
    lookup,
    new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error('DNS lookup timed out'), { code: 'ETIMEOUT' })), DNS_TIMEOUT_MS)),
  ]);
}

const isNoRecord = (error: unknown) => NO_RECORD.has((error as { code?: string }).code ?? '');

/** Whether the domain publishes MX records; guessed addresses on domains without them would just bounce. */
export async function hasMailServer(domain: string): Promise<boolean> {
  try {
    const records = await withTimeout(dns.resolveMx(domain));
    return records.some((record) => record.exchange && record.exchange !== '.');
  } catch {
    return false;
  }
}

/**
 * Whether mail to this domain can be delivered at all:
 *   'no'      the domain doesn't exist, says it takes no mail (null MX), or has neither MX nor an address
 *   'yes'     it has MX records, or an address record senders fall back to
 *   'unknown' DNS didn't answer (timeouts, server failures): don't treat as bad
 */
export async function mailDeliverability(domain: string): Promise<'yes' | 'no' | 'unknown'> {
  try {
    const records = await withTimeout(dns.resolveMx(domain));
    if (records.length > 0 && records.every((record) => !record.exchange || record.exchange === '.')) return 'no';
    if (records.length > 0) return 'yes';
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOTFOUND') return 'no';
    if (!isNoRecord(error)) return 'unknown';
  }
  // No MX: senders deliver to the domain's own address (RFC 5321 "implicit MX").
  try {
    const addresses = await withTimeout(dns.resolve4(domain));
    return addresses.length > 0 ? 'yes' : 'no';
  } catch (error) {
    return isNoRecord(error) ? 'no' : 'unknown';
  }
}

/** The domain's mail servers, best first. [] when it takes no mail; null when DNS didn't answer. */
export async function mailHosts(domain: string): Promise<string[] | null> {
  try {
    const records = await withTimeout(dns.resolveMx(domain));
    if (records.length > 0) {
      return records
        .sort((a, b) => a.priority - b.priority)
        .map((record) => record.exchange.replace(/\.+$/, ''))
        .filter(Boolean);
    }
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOTFOUND') return [];
    if (!isNoRecord(error)) return null;
  }
  // No MX: mail goes to the domain's own address, when it has one.
  try {
    return (await withTimeout(dns.resolve4(domain))).length > 0 ? [domain] : [];
  } catch (error) {
    return isNoRecord(error) ? [] : null;
  }
}
