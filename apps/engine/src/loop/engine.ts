import { and, asc, engineState, eq, intents, type Db, type IntentRow, type PositionRow } from '@lanx/db';
import type { Alert } from '../alerts';
import type { Env } from '../env';
import type { Executor } from '../hl/executor';
import type { Feed } from '../hl/feed';
import { errText, log } from '../log';
import type { VolService } from '../vol/service';
import { handleIntent, type IntentDeps } from './intents';
import { KeyedLock } from './lock';
import { closePosition, tickPosition, type PosCtx } from './position';
import { loadOpen, unsettled, type Store } from './store';

const STALE_MS = 15_000;
const WS_DOWN_MS = 30_000;
const INTENT_POLL_MS = 700;
const BEAT_MS = 5000;
const SLOW_TICK_MS = 15_000;

export interface EngineDeps {
  env: Env;
  db: Db;
  feed: Feed;
  vol: VolService;
  exec: Executor;
  store: Store;
  alert: Alert;
  keyValidUntil: (user: string) => number | null;
  mayOpen: (user: string) => Promise<string | null>;
}

export class Engine {
  readonly book = new Map<string, PositionRow>();
  private locks = new KeyedLock();
  private retryAt = new Map<string, number>();
  private reserved = new Map<string, number>();
  private lastTick = new Map<string, number>();
  private taken = new Set<string>();
  private paused: boolean;
  private stopped = false;
  private ctx: PosCtx;
  private timers: ReturnType<typeof setInterval>[] = [];

  constructor(private d: EngineDeps) {
    this.paused = d.env.pauseOpens;
    this.ctx = { cfg: d.env.cfg, exec: d.exec, store: d.store, alert: d.alert, now: Date.now, keyValidUntil: d.keyValidUntil, retryAt: this.retryAt };
  }

  hasOpen(user: string): boolean {
    for (const p of this.book.values()) if (p.userAddress === user) return true;
    return false;
  }

  coins(): Set<string> {
    return new Set([...this.book.values()].map((p) => p.coin));
  }

  async start(): Promise<void> {
    await this.readCommands();
    for (const p of await loadOpen(this.d.db, this.d.exec.paper)) {
      this.book.set(p.id, p);
      try {
        await this.recover(p);
      } catch (e) {
        log('error', 'recovery failed', { position: p.id, err: errText(e) });
        await this.d.alert(`recover:${p.id}`, `could not recover ${p.coin} after a restart: ${errText(e)}`);
      }
    }
    this.d.feed.watch(this.coins());
    log('info', 'engine started', { mode: this.d.env.mode, network: this.d.env.network, positions: this.book.size, paused: this.paused });
    this.every(this.d.env.tickMs, () => this.tick());
    this.every(INTENT_POLL_MS, () => this.pollIntents());
    this.every(BEAT_MS, () => this.beat());
    await this.beat();
  }

  /** Waits for work in progress, so a restart never cuts an order in half. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    const until = Date.now() + 15_000;
    while (Date.now() < until && ([...this.book.keys()].some((id) => this.locks.busy(id)) || this.taken.size > 0)) await new Promise((r) => setTimeout(r, 100));
  }

  private every(ms: number, f: () => Promise<void>): void {
    let running = false;
    this.timers.push(
      setInterval(() => {
        if (running || this.stopped) return;
        running = true;
        f()
          .catch((e) => log('error', 'loop error', { err: errText(e) }))
          .finally(() => {
            running = false;
          });
      }, ms),
    );
  }

  /** The engine stopped in the middle of something: find out what happened on Hyperliquid. */
  private async recover(p: PositionRow): Promise<void> {
    for (const a of await unsettled(this.d.db, p.id)) {
      const f = await this.d.exec.lookup(p, a.cloid as string);
      if (f.sz !== 0) {
        p.cashUsd -= f.sz * f.px;
        p.held += f.sz;
        p.feesUsd += f.fee + f.builderFee;
      }
      await this.d.store.settle(a.id, { heldAfter: p.held, px: f.sz === 0 ? null : f.px, sz: f.sz, fee: f.fee, builderFee: f.builderFee }, p);
    }
    if (p.status === 'opening') {
      if (p.held !== 0) {
        p.status = 'open';
        p.openedAt = new Date();
      } else {
        p.status = 'closed';
        p.closeReason = 'admin';
        p.closedAt = new Date();
        p.note = 'stopped before the first order';
        this.book.delete(p.id);
      }
      await this.d.store.save(p);
    }
    if (p.intentNonce) {
      const ok = p.status !== 'closed';
      await this.d.db
        .update(intents)
        .set({ status: ok ? 'done' : 'rejected', error: ok ? null : 'The engine restarted. Nothing was opened.', positionId: ok ? p.id : null, doneAt: new Date() })
        .where(and(eq(intents.userAddress, p.userAddress), eq(intents.nonce, p.intentNonce), eq(intents.status, 'new')));
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    this.d.feed.watch(this.coins());
    if (this.d.feed.wsDownSince !== null && now - this.d.feed.wsDownSince > WS_DOWN_MS) await this.d.alert('ws', 'Hyperliquid WebSocket has been down for more than 30 seconds');
    for (const p of [...this.book.values()]) {
      const last = this.lastTick.get(p.id) ?? now;
      this.lastTick.set(p.id, last);
      if (now - last > SLOW_TICK_MS) await this.d.alert(`slow:${p.id}`, `${p.coin} has not been checked for ${Math.round((now - last) / 1000)} s`);
      // Still busy with the previous pass or with the user's own request.
      if (this.locks.busy(p.id)) continue;
      void this.locks.run(p.id, () => this.one(p)).catch((e) => log('error', 'tick failed', { position: p.id, err: errText(e) }));
    }
  }

  private async one(p: PositionRow): Promise<void> {
    if (p.status === 'closed') {
      this.drop(p);
      return;
    }
    const m = this.d.feed.market(p.coin);
    const t = this.d.feed.tick(p.coin);
    if (!m || !t || Date.now() - t.at > STALE_MS) {
      await this.d.alert(`price:${p.coin}`, `no fresh price for ${p.coin}`);
      return;
    }
    await tickPosition(p, m, t, await this.surface(p.coin), this.ctx);
    this.lastTick.set(p.id, Date.now());
    if ((p.status as string) === 'closed') this.drop(p);
  }

  /** The surface in memory is used at once; a refresh never holds up a tick. */
  private async surface(coin: string) {
    return this.d.vol.peek(coin) ?? this.d.vol.get(coin);
  }

  private drop(p: PositionRow): void {
    this.book.delete(p.id);
    this.lastTick.delete(p.id);
  }

  private async pollIntents(): Promise<void> {
    const rows = await this.d.db.select().from(intents).where(eq(intents.status, 'new')).orderBy(asc(intents.createdAt)).limit(50);
    for (const r of rows) {
      if (this.taken.has(r.id)) continue;
      this.taken.add(r.id);
      void this.intent(r)
        .catch((e) => log('error', 'intent failed', { intent: r.id, err: errText(e) }))
        .finally(() => this.taken.delete(r.id));
    }
  }

  private async intent(r: IntentRow): Promise<void> {
    const deps: IntentDeps = {
      db: this.d.db,
      ctx: this.ctx,
      vol: this.d.vol,
      market: (c) => this.d.feed.market(c),
      tick: (c) => this.d.feed.tick(c),
      freshTick: (c) => this.d.feed.fresh(c, 4000),
      book: this.book,
      reserved: this.reserved,
      pauseOpens: () => this.paused,
      mayOpen: this.d.mayOpen,
    };
    await this.locks.run(`user:${r.userAddress}`, async () => {
      const p = [...this.book.values()].find((x) => x.userAddress === r.userAddress && x.coin === r.coin);
      // A close waits for the pass in progress on the same position.
      if (p) await this.locks.run(p.id, () => handleIntent(r, deps));
      else await handleIntent(r, deps);
    });
    for (const p of [...this.book.values()]) if (p.status === 'closed') this.drop(p);
  }

  private async beat(): Promise<void> {
    await this.readCommands();
    const value = { at: Date.now(), mode: this.d.env.mode, pauseOpens: this.paused, open: this.book.size };
    await this.d.db.insert(engineState).values({ key: 'heartbeat', value }).onConflictDoUpdate({ target: engineState.key, set: { value, updatedAt: new Date() } });
  }

  /** Kill switches: environment first, then the admin command. */
  private async readCommands(): Promise<void> {
    const rows = await this.d.db.select().from(engineState);
    const get = (k: string) => rows.find((r) => r.key === k)?.value as Record<string, unknown> | undefined;
    this.paused = this.d.env.pauseOpens || this.d.env.closeAll || get('pause')?.on === true;
    const closeAll = this.d.env.closeAll || get('closeAll')?.on === true;
    if (!closeAll) return;
    this.paused = true;
    for (const p of this.book.values()) {
      if (p.status === 'closing' || p.status === 'closed' || this.locks.busy(`closeall:${p.id}`)) continue;
      void this.locks.run(`closeall:${p.id}`, () =>
        this.locks.run(p.id, async () => {
          const m = this.d.feed.market(p.coin);
          const t = this.d.feed.tick(p.coin);
          if (m && t && p.status !== 'closed') await closePosition(p, m, t.mark, 'admin', this.ctx);
          if ((p.status as string) === 'closed') this.drop(p);
        }),
      ).catch((e) => log('error', 'close all failed', { position: p.id, err: errText(e) }));
    }
  }
}
