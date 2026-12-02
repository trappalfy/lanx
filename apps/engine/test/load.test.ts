import { DEFAULT_CONFIG, hedgeTarget, yearsBetween } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveExecutor, type HlFill } from '../src/hl/live';
import { Limiter } from '../src/hl/limiter';
import { KeyedLock } from '../src/loop/lock';
import { tickPosition, type PosCtx } from '../src/loop/position';
import { Settler } from '../src/loop/settle';
import { BTC, DAY, at, memStore, position, surface } from './helpers';

/** The engine's own code against a Hyperliquid that counts weight as the real one does. */
const START = Date.UTC(2026, 11, 3, 12, 0, 5);
const LIMIT = 1200;
const LIGHT = ['clearinghouseState', 'orderStatus', 'spotClearinghouseState'];

/** `margin` is the equity of the isolated position at the price `px`. */
interface Acc { size: number; margin: number; px: number; fills: HlFill[]; stops: string[] }

function exchange(price: () => number, taken: () => number = () => 0) {
  const accs = new Map<string, Acc>();
  const win: { t: number; w: number }[] = [];
  const s = { refused: 0, peak: 0, tid: 1, byType: {} as Record<string, number>, accs, signers: new Map<string, string>() };
  const spend = (w: number): boolean => {
    const now = Date.now();
    while (win.length > 0 && (win[0] as { t: number }).t <= now - 60_000) win.shift();
    const sum = win.reduce((n, x) => n + x.w, 0);
    if (sum + w + taken() > LIMIT) return false;
    win.push({ t: now, w });
    s.peak = Math.max(s.peak, sum + w);
    return true;
  };
  /** A signed request does not name its account; the cloid names the position, and here that is the account. */
  const now = (a: Acc) => {
    a.margin += a.size * (price() - a.px);
    a.px = price();
    return a;
  };
  const acc = (u: string) => now(accs.get(u) as Acc);
  const byCloid = (c: string) => now(accs.get(c.slice(2, 18)) as Acc);
  vi.stubGlobal('fetch', async (u: unknown, o?: { body?: string }) => {
    const url = String((u as { url?: string }).url ?? u);
    const b = JSON.parse(o?.body ?? (await (u as Request).text())) as { type?: string; user: string; signature?: { r: string }; action?: { type: string; ntli?: number; orders?: { b: boolean; s: string; c: string; t: { trigger?: unknown } }[]; cancels?: { cloid: string }[] } };
    const type = b.action ? `x:${b.action.type}` : (b.type as string);
    s.byType[type] = (s.byType[type] ?? 0) + 1;
    if (!spend(b.action ? 1 : LIGHT.includes(type) ? 2 : 20)) {
      s.refused++;
      return new Response('{}', { status: 429 });
    }
    await new Promise((r) => setTimeout(r, 120));
    const json = (x: unknown) => Response.json(x);
    if (url.endsWith('/exchange') && b.action) {
      const x = b.action;
      const ok = (data: unknown) => json({ status: 'ok', response: data });
      if (x.type === 'cancelByCloid') {
        const a = byCloid((x.cancels as { cloid: string }[])[0]?.cloid as string);
        a.stops = a.stops.filter((c) => !x.cancels?.some((y) => y.cloid === c));
        return ok({ type: 'cancel', data: { statuses: x.cancels?.map(() => 'success') } });
      }
      if (x.type === 'updateIsolatedMargin') {
        acc(s.signers.get(b.signature?.r as string) as string).margin += (x.ntli as number) / 1e6;
        return ok({ type: 'default' });
      }
      const r = x.orders?.[0];
      if (!r) return ok({ type: 'default' });
      const a = byCloid(r.c);
      if (r.t.trigger) {
        a.stops.push(r.c);
        return ok({ type: 'order', data: { statuses: [{ resting: { oid: s.tid++ } }] } });
      }
      const sz = Number(r.s);
      const was = a.size;
      a.size = Number((a.size + (r.b ? sz : -sz)).toFixed(5));
      if (Math.abs(a.size) < Math.abs(was)) a.margin *= a.size / was;
      else a.margin += (sz * price()) / 20;
      a.fills.push({ coin: 'BTC', px: String(price()), sz: r.s, side: r.b ? 'B' : 'A', time: Date.now(), fee: (sz * price() * 0.00044).toFixed(6), tid: s.tid++, cloid: r.c });
      return ok({ type: 'order', data: { statuses: [{ filled: { totalSz: r.s, avgPx: String(price()), oid: s.tid++ } }] } });
    }
    const a = acc(b.user);
    if (type === 'userAbstraction') return json('unifiedAccount');
    if (type === 'spotClearinghouseState') return json({ balances: [{ coin: 'USDC', total: '500', hold: '0' }] });
    if (type === 'userFillsByTime') return json(a.fills);
    if (type === 'frontendOpenOrders') return json(a.stops.map((cloid) => ({ coin: 'BTC', cloid })));
    if (type === 'clearinghouseState')
      return json({ withdrawable: '0', marginSummary: { accountValue: '0' }, assetPositions: a.size === 0 ? [] : [{ position: { coin: 'BTC', szi: String(a.size), entryPx: '1', leverage: { type: 'isolated', value: 20 }, marginUsed: String(a.margin), liquidationPx: null, unrealizedPnl: '0' } }] });
    return json([]);
  });
  return s;
}

function world(n: number, over: (k: number) => Partial<PositionRow> = () => ({}), taken: () => number = () => 0) {
  let px = 100_000;
  const x = exchange(() => px, taken);
  const limiter = new Limiter(1000);
  // One key per account, as in production: the SDK sends the actions of one key one after another.
  const agents = new Map<string, ReturnType<typeof privateKeyToAccount>>();
  const note = (u: string, sig: `0x${string}`) => (x.signers.set(sig.slice(0, 66), u), sig);
  const exec = liveExecutor({
    apiUrl: 'https://hl.test', network: 'Mainnet', cfg: DEFAULT_CONFIG, builder: null, builderFeeF: 0, limiter,
    signer: async (u) => {
      const a = agents.get(u) ?? privateKeyToAccount(generatePrivateKey());
      agents.set(u, a);
      return { ...a, signTypedData: async (d) => note(u, await a.signTypedData(d)) } as typeof a;
    },
  });
  const mem = memStore();
  const locks = new KeyedLock();
  const settler = new Settler({ exec, store: mem.store, market: () => BTC, locks });
  const alerts: string[] = [];
  const ctx: PosCtx = {
    cfg: DEFAULT_CONFIG, exec, store: mem.store, alert: async (k) => void alerts.push(k), now: Date.now, keyValidUntil: () => null, retryAt: new Map(), checkedAt: new Map(),
    owed: { order: (p, id, c) => settler.order(p, id, c), closed: (p) => settler.closed(p) },
  };
  const book: PositionRow[] = Array.from({ length: n }, (_, k) => {
    const userAddress = `0x${String(k + 1).padStart(40, '0')}`;
    const id = `${(k * 0x9e3779b1 >>> 0).toString(16).padStart(8, '0')}-4e5f-6071-8293-${String(k).padStart(12, '0')}`;
    const p = position({ id, userAddress, paper: false, expiry: new Date(START + 7 * DAY), createdAt: new Date(START - 3_600_000), openedAt: new Date(START), budgetUsd: 100, q: 0.03, marginUsd: 115, ...over(k) });
    p.held = Number(hedgeTarget(p.kind, p.q, { S: px, K: p.strike, T: yearsBetween(START, p.expiry.getTime()), sigma: 0.6 }).toFixed(5));
    p.cashUsd = -p.held * px;
    p.lastMark = px;
    p.stopCloid = `0x${id.replaceAll('-', '').slice(0, 16)}57${'0'.repeat(14)}`;
    p.stopPx = p.held > 0 ? px * 0.9 : px * 1.1;
    const a: Acc = { size: p.held, margin: 115, px, fills: [{ coin: 'BTC', px: String(px), sz: String(Math.abs(p.held)), side: p.held > 0 ? 'B' : 'A', time: START - 1000, fee: '0', tid: x.tid++, cloid: `0x${id.replaceAll('-', '').slice(0, 16)}0d${'0'.repeat(14)}` }], stops: [p.stopCloid] };
    x.accs.set(userAddress, a);
    x.accs.set(id.replaceAll('-', '').slice(0, 16), a);
    return p;
  });
  const ticked = new Map<string, number>();
  let worst = 0;
  const tick = () => {
    for (const p of book) {
      if (p.status === 'closed') continue;
      worst = Math.max(worst, Date.now() - (ticked.get(p.id) ?? Date.now()));
      if (!ticked.has(p.id)) ticked.set(p.id, Date.now());
      if (locks.busy(p.id)) continue;
      void locks.run(p.id, async () => {
        await tickPosition(p, BTC, at(px, { at: Date.now() }), surface, ctx);
        ticked.set(p.id, Date.now());
      });
    }
  };
  async function run(ms: number, path: (t: number) => number = () => px) {
    for (let t = 0; t < ms; t += 1000) {
      px = path(t);
      if (t % 3000 === 0) tick();
      if (t % 5000 === 0) void settler.step();
      // What the rest of the engine asks for.
      if (t % 30_000 === 0) void limiter.take(40, 'user');
      if (t % 25_000 === 0) void limiter.take(33, 'later');
      await vi.advanceTimersByTimeAsync(1000);
    }
  }
  const off = (p: PositionRow) => Math.abs(p.held - hedgeTarget(p.kind, p.q, { S: px, K: p.strike, T: yearsBetween(Date.now(), p.expiry.getTime()), sigma: 0.6 })) / p.q;
  return { x, run, book, limiter, settler, mem, alerts, off, worst: () => worst, resetWorst: () => void (worst = 0) };
}

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const MIN = 60_000;
const N = Number(process.env.LOAD_N ?? 100);

describe(`${N} positions on one market`, () => {
  it('a calm hour', async () => {
    const w = world(N);
    await w.run(60 * MIN);
    console.log('calm', { refused: w.x.refused, peak: w.x.peak, worst: w.worst(), byType: w.x.byType });
    expect(w.x.byType.clearinghouseState).toBeGreaterThanOrEqual(N * 29);
    expect(w.x.byType.userFunding).toBe(N);
    expect(w.x.refused).toBe(0);
    expect(w.worst()).toBeLessThan(15_000);
  }, 120_000);

  it('a crash and a bounce: everybody rebalances at once, twice', async () => {
    const w = world(N);
    await w.run(3 * MIN);
    w.resetWorst();
    await w.run(60_000, (t) => 100_000 - 3000 * Math.min(1, t / 20_000));
    const late = w.book.filter((p) => p.status === 'open' && w.off(p) > 0.101).length;
    console.log('crash', { refused: w.x.refused, peak: w.x.peak, worst: w.worst(), late, used: w.limiter.used(), waiting: w.limiter.waiting(), byType: { ...w.x.byType } });
    await w.run(60_000, (t) => 97_000 + 4000 * Math.min(1, t / 20_000));
    const late2 = w.book.filter((p) => p.status === 'open' && w.off(p) > 0.101).length;
    console.log('bounce', { refused: w.x.refused, peak: w.x.peak, worst: w.worst(), late2, used: w.limiter.used(), waiting: w.limiter.waiting(), alerts: [...new Set(w.alerts.map((a) => a.split(':')[0]))] });
    expect(w.x.byType['x:order']).toBeGreaterThanOrEqual(N * 4);
    expect(w.x.byType['x:updateIsolatedMargin'] ?? 0).toBeGreaterThanOrEqual(N);
    // Liquidation stays behind the stop.
    for (const p of w.book) expect((w.x.accs.get(p.userAddress) as { margin: number }).margin).toBeGreaterThan(p.budgetUsd - p.lossUsd);
    expect(w.x.refused).toBe(0);
    expect(w.worst()).toBeLessThan(15_000);
    expect(w.book.every((p) => p.status !== 'attention')).toBe(true);
    expect(late + late2).toBe(0);
    // The journal waits 45 minutes for exact fees.
    await w.run(40 * MIN, () => 101_000);
    console.log('settled', { size: w.settler.size, pending: w.mem.list.filter((x) => x.fill?.feePending).length, refused: w.x.refused });
    expect(w.settler.size).toBe(0);
    expect(w.mem.list.filter((x) => x.fill?.feePending)).toHaveLength(0);
  }, 240_000);

  it('everybody expires in the same minute', async () => {
    const w = world(N, () => ({ expiry: new Date(START + 3 * MIN) }));
    await w.run(3 * MIN + 60_000);
    const left = w.book.filter((p) => p.status !== 'closed').length;
    console.log('expiry', { refused: w.x.refused, peak: w.x.peak, left, used: w.limiter.used() });
    expect(left).toBe(0);
    expect(w.x.refused).toBe(0);
    await w.run(45 * MIN);
    const stops = [...new Set(w.x.accs.values())].reduce((n, a) => n + a.stops.length, 0);
    console.log('after expiry', { settling: w.settler.size, stops, refused: w.x.refused });
    expect(stops).toBe(0);
    expect(w.settler.size).toBe(0);
    for (const p of w.book) expect(p.feesUsd).toBeGreaterThan(0);
  }, 240_000);

  it('another app on the same IP takes everything for two minutes', async () => {
    let taken = 0;
    const w = world(30, () => ({}), () => taken);
    await w.run(3 * MIN);
    taken = LIMIT;
    await w.run(2 * MIN, (t) => 100_000 - 3000 * Math.min(1, t / 20_000));
    expect(w.x.refused).toBeGreaterThan(0);
    // It does not hammer a server that refuses.
    expect(w.x.refused).toBeLessThan(400);
    expect(w.book.filter((p) => p.status === 'attention')).toHaveLength(0);
    taken = 0;
    await w.run(60_000, () => 97_000);
    expect(w.book.filter((p) => p.status === 'open' && w.off(p) > 0.101)).toHaveLength(0);
    expect(w.book.filter((p) => p.status === 'attention')).toHaveLength(0);
    console.log('shared', { refused: w.x.refused, alerts: [...new Set(w.alerts.map((a) => a.split(':')[0]))] });
  }, 120_000);
});
