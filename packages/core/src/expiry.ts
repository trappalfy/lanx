export const DAY_MS = 86_400_000;

export interface ExpiryChoice {
  id: string;
  label: string;
  ts: number;
  quarterly: boolean;
}

/** Last Friday of the given month (0-based) at 08:00 UTC. */
export function lastFriday(year: number, month: number): number {
  const d = new Date(Date.UTC(year, month + 1, 0, 8, 0, 0, 0));
  const back = (d.getUTCDay() - 5 + 7) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.getTime();
}

/** The next `n` quarterly expiries after `now`. */
export function quarterlies(now: number, n: number): number[] {
  const out: number[] = [];
  let y = new Date(now).getUTCFullYear();
  while (out.length < n) {
    for (const m of [2, 5, 8, 11]) {
      const t = lastFriday(y, m);
      if (t > now && out.length < n) out.push(t);
    }
    y++;
  }
  return out;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function quarterlyLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/**
 * Expiries offered by the ticket. Rolling tenors land on a whole minute so the same
 * choice produces the same timestamp in the ticket and on the server.
 */
export function expiryChoices(now: number, tenorsDays: readonly number[], maxTs: number): ExpiryChoice[] {
  const minute = Math.ceil(now / 60_000) * 60_000;
  const out: ExpiryChoice[] = [];
  for (const d of tenorsDays) {
    const ts = minute + d * DAY_MS;
    if (ts <= maxTs) out.push({ id: `${d}d`, label: `${d}d`, ts, quarterly: false });
  }
  for (const ts of quarterlies(now, 2)) {
    // A quarterly closer than a day adds nothing over the 1d tenor.
    if (ts <= maxTs && ts - now > DAY_MS) {
      out.push({ id: `q${ts}`, label: quarterlyLabel(ts), ts, quarterly: true });
    }
  }
  return out;
}

/** Compact countdown: `6d 4h`, `3h 12m`, `45m`, `now`. */
export function countdown(now: number, ts: number): string {
  const ms = ts - now;
  if (ms <= 0) return 'now';
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m % 60}m`;
  return `${Math.max(1, m)}m`;
}
