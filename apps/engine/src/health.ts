const WAIT_MS = 20_000;
const WS_MS = 60_000;
const PAUSE_MS = 5 * 60_000;

export interface Signs {
  /** Answers 429 in the last minutes. */
  refusals: number;
  /** How long urgent requests have been waiting for room. */
  waitMs: number;
  wsDownMs: number;
  /** Positions that were not checked in time. */
  slow: number;
  open: number;
}

/** Why no new position should be taken on right now, or null. */
export function trouble(s: Signs): string | null {
  if (s.refusals >= 3) return 'Hyperliquid refuses requests from this address';
  if (s.waitMs >= WAIT_MS) return `urgent requests have been waiting for ${Math.round(s.waitMs / 1000)} s`;
  if (s.wsDownMs >= WS_MS) return 'the Hyperliquid WebSocket is down';
  if (s.slow >= Math.max(2, s.open * 0.1)) return `${s.slow} positions are not checked in time`;
  return null;
}

/** Refuses new positions by itself while something is wrong, and for a while after. */
export class Breaker {
  private until = 0;
  private tripped = false;

  open(now: number): boolean {
    return now < this.until;
  }

  check(why: string | null, now: number): 'tripped' | 'restored' | null {
    if (why) this.until = now + PAUSE_MS;
    const open = this.open(now);
    if (open === this.tripped) return null;
    this.tripped = open;
    return open ? 'tripped' : 'restored';
  }
}

/** Ends a process that still runs but no longer works; the host starts it again. */
export class Watchdog {
  private last = Date.now();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private limitMs: number,
    private act: () => void,
  ) {}

  alive(): void {
    this.last = Date.now();
  }

  start(): void {
    this.alive();
    this.timer = setInterval(() => {
      if (Date.now() - this.last < this.limitMs) return;
      this.stop();
      this.act();
    }, 5000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
