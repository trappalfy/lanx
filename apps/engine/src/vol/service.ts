import { sigmaFor, type CoreConfig, type VolSurface } from '@lanx/core';
import { volMarks, volSurfaces, type Db } from '@lanx/db';
import { loadSurface } from '@lanx/feeds';
import type { Feed } from '../hl/feed';
import { errText, log } from '../log';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIN_VOLUME = 2_000_000;
const MIN_LEVERAGE = 5;

/** Volatility, refreshed hourly and published so the ticket prices exactly like the engine. */
export class VolService {
  private surfaces = new Map<string, { s: VolSurface; at: number }>();
  private pending = new Map<string, Promise<VolSurface | null>>();
  private retryAt = new Map<string, number>();
  private stopped = false;

  constructor(
    private db: Db,
    private feed: Feed,
    private cfg: CoreConfig,
    private urls: { hl: string; derive: string },
  ) {}

  stop(): void {
    this.stopped = true;
  }

  /** The surface in memory, whatever its age; a stale one beats none for an open position. */
  peek(coin: string): VolSurface | null {
    return this.surfaces.get(coin)?.s ?? null;
  }

  /** A surface that is at most an hour old. */
  async get(coin: string): Promise<VolSurface | null> {
    const e = this.surfaces.get(coin);
    if (e && Date.now() - e.at < HOUR) return e.s;
    return (await this.refresh(coin)) ?? e?.s ?? null;
  }

  refresh(coin: string): Promise<VolSurface | null> {
    const p = this.pending.get(coin) ?? this.load(coin).finally(() => this.pending.delete(coin));
    this.pending.set(coin, p);
    return p;
  }

  private async load(coin: string): Promise<VolSurface | null> {
    const now = Date.now();
    try {
      const s = await loadSurface(coin, { hl: { baseUrl: this.urls.hl }, derive: { baseUrl: this.urls.derive }, maxDays: this.cfg.agentValidDays });
      this.surfaces.set(coin, { s, at: now });
      await this.db.insert(volSurfaces).values({ coin, surface: s, updatedAt: new Date(now) }).onConflictDoUpdate({ target: volSurfaces.coin, set: { surface: s, updatedAt: new Date(now) } });
      const r = sigmaFor(s, now, 1, now + 7 * DAY, this.cfg);
      if (r) await this.db.insert(volMarks).values({ coin, ts: new Date(Math.floor(now / HOUR) * HOUR), sigma: r.base, source: r.source }).onConflictDoNothing();
      return s;
    } catch (e) {
      this.retryAt.set(coin, now + 5 * 60_000);
      log('warn', 'volatility refresh failed', { coin, err: errText(e) });
      return null;
    }
  }

  /** Walks every offered market, one candle request at a time, forever. */
  async run(inUse: () => Set<string>): Promise<void> {
    // Surfaces published by an earlier run cover the first minutes.
    for (const r of await this.db.select().from(volSurfaces)) this.surfaces.set(r.coin, { s: r.surface, at: r.updatedAt.getTime() });
    while (!this.stopped) {
      const now = Date.now();
      const offered = this.feed.all().filter((m) => m.volume24h >= MIN_VOLUME && m.maxLeverage >= MIN_LEVERAGE && m.marginMode !== 'strictIsolated');
      const used = inUse();
      const coins = [...used, ...offered.map((m) => m.coin).filter((c) => !used.has(c))];
      const due = coins.find((c) => now - (this.surfaces.get(c)?.at ?? 0) > HOUR && now > (this.retryAt.get(c) ?? 0));
      if (due) await this.refresh(due);
      // About 32 weight per request; this keeps it far below the 1200 per minute limit.
      await new Promise((r) => setTimeout(r, due ? 4000 : 10_000));
    }
  }
}
