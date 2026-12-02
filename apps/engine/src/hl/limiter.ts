import type { Meter } from '@lanx/feeds';

/** `now` protects a position, `soon` is the routine look at one, `user` waits for an answer on screen, `later` can wait. */
export type Priority = 'now' | 'soon' | 'user' | 'later';

const WINDOW_MS = 60_500;
const ORDER: Priority[] = ['now', 'soon', 'user', 'later'];
/** How full the minute may be for each kind of work to still go. */
const SHARE: Record<Priority, number> = { now: 1, soon: 0.9, user: 0.75, later: 0.5 };
const REFUSED_MS = 10_000;

interface Waiter {
  w: number;
  since: number;
  go: () => void;
}

/** Hyperliquid allows a weight per minute and IP. Everything the engine asks passes here. */
export class Limiter {
  private spent: { t: number; w: number }[] = [];
  private sum = 0;
  private lines: Record<Priority, Waiter[]> = { now: [], soon: [], user: [], later: [] };
  private timer: ReturnType<typeof setTimeout> | null = null;
  private blockedUntil = 0;
  private refusedAt: number[] = [];

  constructor(private perMinute: number) {}

  take(w: number, p: Priority): Promise<void> {
    return new Promise((go) => {
      this.lines[p].push({ w, since: Date.now(), go });
      this.pump();
    });
  }

  /** The limiter as one kind of work sees it. */
  at(p: Priority): Meter {
    return { take: (w) => this.take(w, p), add: (w) => this.spend(w), refused: () => this.refused() };
  }

  /** Hyperliquid answered 429: the IP is over its limit, whoever spent it. */
  refused(): void {
    const now = Date.now();
    this.refusedAt.push(now);
    if (this.refusedAt.length > 1000) this.refusedAt.shift();
    this.blockedUntil = now + REFUSED_MS;
    this.pump();
  }

  refusals(ms: number): number {
    const from = Date.now() - ms;
    return this.refusedAt.filter((t) => t > from).length;
  }

  used(): number {
    const from = Date.now() - WINDOW_MS;
    while (this.spent.length > 0 && (this.spent[0] as { t: number }).t <= from) this.sum -= (this.spent.shift() as { w: number }).w;
    return this.sum;
  }

  waiting(): number {
    return ORDER.reduce((n, p) => n + this.lines[p].length, 0);
  }

  /** How long the oldest urgent request has been waiting, ms. */
  longestWait(): number {
    const first = this.lines.now[0];
    return first ? Date.now() - first.since : 0;
  }

  private spend(w: number): void {
    if (w <= 0) return;
    this.spent.push({ t: Date.now(), w });
    this.sum += w;
  }

  private next(): Priority | null {
    if (Date.now() < this.blockedUntil) return null;
    const used = this.used();
    for (const p of ORDER) {
      const first = this.lines[p][0];
      if (!first) continue;
      if (used + first.w <= this.perMinute * SHARE[p] || used === 0) return p;
      // Nothing overtakes urgent work that is waiting for room.
      if (p === 'now') return null;
    }
    return null;
  }

  private pump(): void {
    for (let p = this.next(); p; p = this.next()) {
      const x = this.lines[p].shift() as Waiter;
      this.spend(x.w);
      x.go();
    }
    if (this.waiting() === 0 || this.timer) return;
    const now = Date.now();
    const oldest = this.spent[0]?.t ?? now;
    const at = Math.max(this.blockedUntil, oldest + WINDOW_MS);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, Math.min(1000, Math.max(20, at - now)));
  }
}
