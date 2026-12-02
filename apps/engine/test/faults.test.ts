import { DEFAULT_CONFIG, hedgeTarget, intentTypedData, quote, sigmaFor, yearsBetween, type LanxIntent } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Actual, Executor, OrderReq } from '../src/hl/executor';
import { Limiter } from '../src/hl/limiter';
import { paperExecutor } from '../src/hl/paper';
import { Engine } from '../src/loop/engine';
import { tickPosition } from '../src/loop/position';
import { BTC, T0, at, context, memStore, position, surface } from './helpers';

const target = (p: PositionRow, S: number) => hedgeTarget(p.kind, p.q, { S, K: p.strike, T: yearsBetween(T0, p.expiry.getTime()), sigma: 0.6 });

function calm(over: Partial<PositionRow> = {}): PositionRow {
  const p = position({ paper: false, stopPx: 80_000, stopCloid: '0x1', feesUsd: 1, held: 0.02, cashUsd: -2000, lastMark: 100_000, marginUsd: 130 });
  p.q = 0.02 / (target(position(), 100_000) / 0.03);
  return Object.assign(p, over);
}

/** A Hyperliquid that fills everything; `fills` may lag behind the size. */
function exchange(over: Partial<Executor> = {}) {
  const hl = { size: 0.02, cash: -2000, margin: 130, listed: { held: 0.02, cash: -2000 }, lag: false, foreign: false };
  const orders: number[] = [];
  const stops: number[] = [];
  const list = () => void (hl.listed = { held: hl.size, cash: hl.cash });
  const exec = {
    ...paperExecutor(0),
    paper: false,
    actual: async (): Promise<Actual> => ({ size: hl.size, margin: hl.margin, liquidated: false, stopFilled: false, foreign: hl.foreign, ledger: { ...hl.listed, fees: 1 }, funding: 0 }),
    async order(r: OrderReq) {
      orders.push(r.sz);
      const was = hl.size;
      hl.size = Number((hl.size + r.sz).toFixed(5));
      hl.cash -= r.sz * r.mark;
      if (Math.abs(hl.size) < Math.abs(was)) hl.margin *= hl.size / was;
      if (!hl.lag) list();
      return { sz: r.sz, px: r.mark, fee: 0, builderFee: 0, estimated: true };
    },
    async setStop(p: PositionRow, _m: unknown, px: number | null) {
      stops.push(px === null ? 0 : p.held);
      return px === null ? null : `0x${stops.length}`;
    },
    ...over,
  } as Executor;
  return { hl, orders, stops, exec, list };
}

describe('an order whose answer was lost', () => {
  it('is looked at before anything else is sent, and the stop gets the real size', async () => {
    const x = exchange();
    let lose = true;
    const send = x.exec.order;
    x.exec.order = async (r) => {
      const f = await send(r);
      if (!lose) return f;
      lose = false;
      throw new Error('HTTP 502');
    };
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    clock.now += 20_000;
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    expect(x.orders).toHaveLength(1);
    expect(p.held).not.toBe(x.hl.size);
    x.stops.length = 0;
    clock.now += 3000;
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    expect(x.orders).toHaveLength(1);
    expect(p.held).toBe(x.hl.size);
    expect(x.stops).toEqual([x.hl.size]);
  });

  it('waits for the list of fills before it calls the change foreign', async () => {
    const x = exchange();
    x.hl.lag = true;
    const send = x.exec.order;
    x.exec.order = async (r) => {
      await send(r);
      throw new Error('HTTP 502');
    };
    const { ctx, clock, alerts } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    clock.now += 20_000;
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    for (let n = 0; n < 2; n++) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(103_500), surface, ctx);
      expect(p.status).toBe('open');
    }
    expect(x.orders).toHaveLength(1);
    x.list();
    for (let n = 0; n < 5; n++) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(103_500), surface, ctx);
    }
    expect(x.orders).toHaveLength(1);
    expect(p).toMatchObject({ status: 'open', held: x.hl.size });
    expect(p.cashUsd).toBeCloseTo(x.hl.cash, 6);
    expect(alerts.some((a) => a.startsWith('attention'))).toBe(false);
  });
});

describe('a trade by hand', () => {
  it('is named as such even when the fills never explain it', async () => {
    const x = exchange();
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    x.hl.size = 0.005;
    for (let t = 0; t < 180_000; t += 3000) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(100_000), surface, ctx);
    }
    expect(p.status).toBe('attention');
  });

  it('takes the cash once the fills are listed', async () => {
    const x = exchange();
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    x.hl.size = 0.005;
    x.hl.cash = -500;
    x.hl.foreign = true;
    for (let t = 0; t < 180_000; t += 3000) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(100_000), surface, ctx);
    }
    expect(p.status).toBe('attention');
    x.list();
    for (let t = 0; t < 180_000; t += 3000) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(100_000), surface, ctx);
    }
    expect(p).toMatchObject({ status: 'attention', held: 0.005, cashUsd: -500 });
  });
});

describe('margin after a reducing order', () => {
  it('is topped up at once: Hyperliquid released a part with the size', async () => {
    const x = exchange();
    const asked: number[] = [];
    x.exec.ensureMargin = async (_p, _m, t) => {
      asked.push(t);
      const margin = Math.max(x.hl.margin, t);
      const added = margin - x.hl.margin;
      x.hl.margin = margin;
      return { margin, added };
    };
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    asked.length = 0;
    clock.now += 20_000;
    x.hl.margin += x.hl.size * (97_800 - 100_000);
    await tickPosition(p, BTC, at(97_800), surface, ctx);
    expect(x.orders.at(-1)).toBeLessThan(0);
    expect(asked).toHaveLength(1);
  });
});

describe('the engine', () => {
  const NOW = Date.UTC(2026, 11, 3, 12);
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  function engine(exec: Executor, o: { mayOpen?: () => Promise<string | null>; px?: () => number } = {}) {
    let n = 0;
    const done: { status: string; error: string | null }[] = [];
    const db = {
      insert: () => ({ values: (v: Partial<PositionRow>) => ({ onConflictDoNothing: () => ({ returning: async () => [position({ ...v, id: `0000000${++n}-4e5f-6071-8293-a4b5c6d7e8f9`, status: 'opening' })] }), onConflictDoUpdate: async () => {} }) }),
      update: () => ({ set: (s: { status: string; error: string | null }) => ({ where: async () => void done.push(s) }) }),
      select: () => ({ from: () => ({ where: async () => [] }) }),
    };
    const px = o.px ?? (() => 100_000);
    const tick = () => at(px(), { at: Date.now() });
    const feed = { wsDownSince: null, market: (coin: string) => ({ ...BTC, coin, symbol: coin }), tick, fresh: async () => tick(), all: () => [BTC], watch() {} };
    const alerts: string[] = [];
    const e = new Engine({
      env: { cfg: DEFAULT_CONFIG, pauseOpens: false, closeAll: false }, db, feed, vol: { peek: () => surface, get: async () => surface }, exec, store: memStore().store,
      alert: async (k: string) => void alerts.push(k), keyValidUntil: () => null, mayOpen: o.mayOpen ?? (async () => null), limiter: new Limiter(1000), alive() {},
    } as unknown as ConstructorParameters<typeof Engine>[0]);
    // The loops are private.
    const inner = e as unknown as { tick(): Promise<void>; health(): Promise<void>; refuses: boolean; intent(r: unknown): Promise<void>; lastTick: Map<string, number> };
    const wallet = privateKeyToAccount(generatePrivateKey());
    const send = async (action: 'open' | 'close', coin = 'BTC', w = wallet) => {
      const now = Math.floor(Date.now() / 1000);
      const expiry = now + 7 * 86_400;
      const sig = sigmaFor(surface, Date.now(), 1, expiry * 1000, DEFAULT_CONFIG) as { sigma: number };
      const q = quote({ kind: 'up', S: 100_000, K: 100_000, T: yearsBetween(Date.now(), expiry * 1000), sigma: sig.sigma, budget: 100, market: BTC }, DEFAULT_CONFIG);
      const i = { action, dex: '', coin, kind: 'up', strike: '100000', expiry, budget: '100', maxSizeX: q.sizeX.toFixed(4), nonce: `${Date.now()}${Math.floor(Math.random() * 1e9)}`, deadline: now + 50 } as LanxIntent;
      const signature = await w.signTypedData(intentTypedData(i, 1));
      return inner.intent({ id: crypto.randomUUID(), userAddress: w.address.toLowerCase(), coin, action, payload: i, nonce: i.nonce, chainId: 1, signature });
    };
    return { e, inner, send, done, alerts };
  }

  it('opens that fail do not switch new positions off for everybody', async () => {
    const exec = { ...paperExecutor(0), prepare: async () => { await new Promise((r) => setTimeout(r, 1500)); throw new Error('Not enough USDC'); } } as Executor;
    const x = engine(exec);
    for (let k = 0; k < 3; k++) {
      const p = x.send('open', 'BTC', privateKeyToAccount(generatePrivateKey()));
      await vi.advanceTimersByTimeAsync(700);
      await x.inner.tick();
      await vi.advanceTimersByTimeAsync(2000);
      await p;
    }
    await vi.advanceTimersByTimeAsync(40_000);
    await x.inner.tick();
    await x.inner.health();
    expect(x.done.every((d) => d.status === 'rejected')).toBe(true);
    expect(x.inner.refuses).toBe(false);
    expect(x.inner.lastTick.size).toBe(0);
  });

  it('an opening order that filled without an answer is kept and protected', async () => {
    const x = exchange();
    Object.assign(x.hl, { size: 0, cash: 0, listed: { held: 0, cash: 0 } });
    const send = x.exec.order;
    x.exec.order = async (r) => {
      await send(r);
      throw new Error('HTTP 502');
    };
    const y = engine(x.exec);
    const p = y.send('open');
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
    expect(x.orders).toHaveLength(1);
    expect(y.done.at(-1)).toMatchObject({ status: 'done' });
    const q = [...y.e.book.values()][0] as PositionRow;
    expect(q).toMatchObject({ status: 'open', held: x.hl.size });
    expect(x.stops).toEqual([x.hl.size]);
  });

  it('an opening order that did not fill opens nothing', async () => {
    const x = exchange({ order: async () => ({ sz: 0, px: 0, fee: 0, builderFee: 0 }) });
    Object.assign(x.hl, { size: 0, cash: 0, listed: { held: 0, cash: 0 } });
    const y = engine(x.exec);
    const p = y.send('open');
    await vi.advanceTimersByTimeAsync(20_000);
    await p;
    expect(y.done.at(-1)).toMatchObject({ status: 'rejected', error: 'The order did not fill. Try again.' });
    expect(y.e.book.size).toBe(0);
  });

  it('a close does not wait behind an open of the same person on another coin', async () => {
    const exec = paperExecutor(0);
    let hold = false;
    const y = engine({ ...exec, prepare: async () => { if (hold) await new Promise((r) => setTimeout(r, 30_000)); } } as Executor);
    await y.send('open', 'ETH');
    hold = true;
    const slow = y.send('open', 'BTC');
    await vi.advanceTimersByTimeAsync(100);
    const close = y.send('close', 'ETH');
    await vi.advanceTimersByTimeAsync(2000);
    await close;
    expect(y.done.at(-1)).toMatchObject({ status: 'done' });
    expect([...y.e.book.values()].map((p) => p.coin)).toEqual(['BTC']);
    await vi.advanceTimersByTimeAsync(40_000);
    await slow;
  });

  it('a close that was in time does not expire while it waits for the pass in progress', async () => {
    const exec = paperExecutor(0);
    const y = engine(exec);
    await y.send('open');
    const id = [...y.e.book.keys()][0] as string;
    const locks = (y.e as unknown as { locks: { run(k: string, f: () => Promise<void>): Promise<void> } }).locks;
    void locks.run(id, () => new Promise((r) => setTimeout(r, 90_000)));
    const close = y.send('close');
    await vi.advanceTimersByTimeAsync(95_000);
    await close;
    expect(y.done.at(-1)).toMatchObject({ status: 'done' });
  });

  it('does not open on a price that moved while the account was being prepared', async () => {
    let px = 100_000;
    const exec = { ...paperExecutor(0), prepare: async () => void (px = 103_000) } as Executor;
    const y = engine(exec, { px: () => px });
    await y.send('open');
    expect(y.done.at(-1)).toMatchObject({ status: 'rejected' });
    expect(y.e.book.size).toBe(0);
  });
});
