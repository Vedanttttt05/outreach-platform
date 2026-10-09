const DAY_MS = 86_400_000;

export const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * DAY_MS);

/** Midnight of `now`'s calendar day in `timeZone`, as an instant (time zones without DST, such as India's). */
export function startOfDay(now: Date, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const sinceMidnightMs = ((part('hour') * 60 + part('minute')) * 60 + part('second')) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - sinceMidnightMs);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Day of the week (0 = Sunday) and hour of `now` in `timeZone`. */
export function localTime(now: Date, timeZone: string): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const weekday = WEEKDAYS.indexOf(parts.find((p) => p.type === 'weekday')?.value ?? '');
  return { weekday, hour: Number(parts.find((p) => p.type === 'hour')?.value ?? 0) };
}

/** When real emails may go out: from `start` to `end` o'clock in `timeZone`, weekdays only unless `weekends`. */
export interface SendWindow {
  start: number;
  end: number;
  weekends: boolean;
  timeZone: string;
}

const isWeekend = (weekday: number) => weekday === 0 || weekday === 6;

export function inSendWindow(now: Date, window: SendWindow): boolean {
  const { weekday, hour } = localTime(now, window.timeZone);
  return (window.weekends || !isWeekend(weekday)) && hour >= window.start && hour < window.end;
}

/** The next time the window opens after `now` (time zones without DST, such as India's). */
export function nextSendWindow(now: Date, window: SendWindow): Date {
  const midnight = startOfDay(now, window.timeZone);
  for (let day = 0; day <= 7; day++) {
    // Noon keeps the weekday right whatever the offset; the window opens at `start` that day.
    const noon = new Date(midnight.getTime() + day * DAY_MS + 12 * 3_600_000);
    const opens = new Date(midnight.getTime() + day * DAY_MS + window.start * 3_600_000);
    if ((window.weekends || !isWeekend(localTime(noon, window.timeZone).weekday)) && opens > now) return opens;
  }
  return now;
}

/** "Mon–Fri 10:00–17:00", "every day 09:00–18:00". */
export function describeSendWindow(window: SendWindow): string {
  const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;
  return `${window.weekends ? 'every day' : 'Mon–Fri'} ${hour(window.start)}–${hour(window.end)}`;
}

/** "Mon 12 Oct, 10:00" in `timeZone`. */
export function formatLocal(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('weekday')} ${part('day')} ${part('month')}, ${part('hour')}:${part('minute')}`;
}

/** "3m 12s", "45s". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
