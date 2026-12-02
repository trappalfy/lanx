import { and, asc, engineState, eq, inArray, intents, type Db, type IntentRow, type PositionRow } from '@lanx/db';
import type { Alert } from '../alerts';
import type { Env } from '../env';
import type { Executor } from '../hl/executor';
import { Breaker, trouble } from '../health';
import type { Feed } from '../hl/feed';
import type { Limiter } from '../hl/limiter';
import { errText, log } from '../log';
import type { VolService } from '../vol/service';
import type { Market } from '@lanx/feeds';
import { handleIntent, type IntentDeps } from './intents';
import { KeyedLock } from './lock';
import { closePosition, tickPosition, type PosCtx } from './position';
import { Settler } from './settle';
import { feesOwed, loadOpen, unsettled, type Store } from './store';

const STALE_MS = 15_000;
const WS_DOWN_MS = 30_000;
const INTENT_POLL_MS = 700;
const BEAT_MS = 5000;
const SLOW_TICK_MS = 15_000;
/** Not checked for this long counts against the health of the whole engine. */
const VERY_SLOW_MS = 30_000;
const REFUSALS_MS = 5 * 60_000;
const SETTLE_MS = 5000;
const PUBLISH_MS = 20_000;
const MIN_LEVERAGE = 5;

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
  limiter: Limiter;
  /** The loops are running and the database answers. */
  alive: () => void;
}

export class Engine {
  readonly book = new Map<string, PositionRow>();
  private locks = new KeyedLock();
  private retryAt = new Map<string, number>();
  private reserved = new Map<string, number>();
  private lastTick = new Map<string, number>();
  private taken = new Set<string>();
  private breaker = new Breaker();
  private settler: Settler;
  /** By the operator; the breaker comes on top. */
  private paused: boolean;
  private stopped = false;
  private ctx: PosCtx;
  private timers: ReturnType<typeof setInterval>[] = [];

  constructor(private d: EngineDeps) {
    this.paused = d.env.pauseOpens;
    this.settler = new Settler({ exec: d.exec, store: d.store, market: (c) => d.feed.market(c), locks: this.locks });
    const owed = { order: (p: PositionRow, id: number, cloid: string) => this.settler.order(p, id, cloid), closed: (p: PositionRow) => this.settler.closed(p) };
    this.ctx = { cfg: d.env.cfg, exec: d.exec, store: d.store, alert: d.alert, now: Date.now, keyValidUntil: d.keyValidUntil, retryAt: this.retryAt, checkedAt: new Map(), owed };
  }

  private get refuses(): boolean {
    return this.paused || this.breaker.open(Date.now());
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
        // Compared with Hyperliquid on the first tick, before anything is sent.
        if (p.status === 'opening') {
          p.status = 'open';
          p.openedAt ??= new Date();
        }
      }
    }
    for (const o of await feesOwed(this.d.db, this.d.exec.paper)) this.settler.order(this.book.get(o.p.id) ?? o.p, o.id, o.cloid);
    this.d.feed.watch(this.watched(), this.coins());
    log('info', 'engine started', { mode: this.d.env.mode, network: this.d.env.network, positions: this.book.size, paused: this.paused });
    this.every(this.d.env.tickMs, () => this.tick());
    this.every(INTENT_POLL_MS, () => this.pollIntents());
    this.every(BEAT_MS, () => this.beat());
    this.every(SETTLE_MS, () => this.settler.step());
    this.every(PUBLISH_MS, () => this.publish());
    await this.beat();
    await this.publish();
  }

  /** Markets the ticket offers. */
  private offered(): Market[] {
    return this.d.feed.all().filter((m) => m.volume24h >= this.d.env.cfg.minVolume24h && m.maxLeverage >= MIN_LEVERAGE && m.marginMode !== 'strictIsolated');
  }

  private watched(): Set<string> {
    return new Set([...this.coins(), ...this.offered().map((m) => m.coin)]);
  }

  /** The list of markets for the site, so it asks Hyperliquid for nothing. */
  private async publish(): Promise<void> {
    const markets = this.offered().map((m) => {
      const t = this.d.feed.tick(m.coin);
      return t ? { ...m, mark: t.mark, oracle: t.oracle, funding: t.funding } : m;
    });
    const value = { at: Date.now(), markets };
    await this.d.db.insert(engineState).values({ key: 'markets', value }).onConflictDoUpdate({ target: engineState.key, set: { value, updatedAt: new Date() } });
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
    this.d.feed.watch(this.watched(), this.coins());
    // An open that failed leaves the book by itself.
    for (const id of this.lastTick.keys()) if (!this.book.has(id)) this.lastTick.delete(id);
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
    this.ctx.checkedAt.delete(p.id);
    for (const k of ['tries', 'close', 'stop', 'margin', 'unsure', 'fills']) this.retryAt.delete(`${k}:${p.id}`);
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
      pauseOpens: () => this.refuses,
      mayOpen: this.d.mayOpen,
    };
    const at = Date.now();
    const mine = () => [...this.book.values()].find((x) => x.userAddress === r.userAddress && x.coin === r.coin);
    const p = mine();
    // A close waits for the pass in progress on the same position, never for an open on another market.
    if (p && p.status !== 'opening' && r.action !== 'open') await this.locks.run(p.id, () => handleIntent(r, deps, at));
    else
      await this.locks.run(`user:${r.userAddress}`, async () => {
        const q = mine();
        if (q) await this.locks.run(q.id, () => handleIntent(r, deps, at));
        else await handleIntent(r, deps, at);
      });
    for (const p of [...this.book.values()]) if (p.status === 'closed') this.drop(p);
  }

  private async health(): Promise<void> {
    const now = Date.now();
    const slow = [...this.book.keys()].filter((id) => now - (this.lastTick.get(id) ?? now) > VERY_SLOW_MS).length;
    const why = trouble({
      refusals: this.d.limiter.refusals(REFUSALS_MS),
      waitMs: this.d.limiter.longestWait(),
      wsDownMs: this.d.feed.wsDownSince === null ? 0 : now - this.d.feed.wsDownSince,
      slow,
      open: this.book.size,
    });
    const turn = this.breaker.check(why, now);
    if (turn === 'tripped') await this.d.alert('breaker', `new positions are paused: ${why}. Open ones are managed as usual`);
    if (turn === 'restored') await this.d.alert('breaker:off', 'new positions are allowed again');
  }

  private async beat(): Promise<void> {
    await this.readCommands();
    await this.health();
    const value = { at: Date.now(), mode: this.d.env.mode, pauseOpens: this.refuses, open: this.book.size };
    await this.d.db.insert(engineState).values({ key: 'heartbeat', value }).onConflictDoUpdate({ target: engineState.key, set: { value, updatedAt: new Date() } });
    this.d.alive();
  }

  /** Kill switches: environment first, then the admin command. */
  private async readCommands(): Promise<void> {
    const rows = await this.d.db.select().from(engineState).where(inArray(engineState.key, ['pause', 'closeAll']));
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
