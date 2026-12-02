import { hedgeTarget, yearsBetween } from '@lanx/core';
import { describe, expect, it } from 'vitest';
import type { Actual, Executor } from '../src/hl/executor';
import { paperExecutor } from '../src/hl/paper';
import { closePosition, resync, tickPosition, topUpMargin, trade } from '../src/loop/position';
import { BTC, DAY, T0, at, context, position, surface } from './helpers';

const target = (p: ReturnType<typeof position>, S: number, now = T0) => hedgeTarget(p.kind, p.q, { S, K: p.strike, T: yearsBetween(now, p.expiry.getTime()), sigma: 0.6 });

describe('rebalance', () => {
  it('trades to the target and puts a stop behind it', async () => {
    const { ctx, mem } = context();
    const p = position();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p.held).toBeCloseTo(target(p, 100_000), 4);
    expect(mem.types()).toEqual(['rebalance', 'backstop']);
    expect(p.stopPx).toBeLessThan(100_000);
    // The stop is where the whole budget is gone.
    expect(p.pnlUsd + p.held * ((p.stopPx as number) - 100_000)).toBeCloseTo(-100, 0);
  });

  it('does nothing inside the band: 10% for one side, 15% for Both', async () => {
    for (const [kind, off, trades] of [['up', 0.09, 0], ['up', 0.11, 1], ['both', 0.14, 0], ['both', 0.16, 1]] as const) {
      const { ctx, mem } = context();
      const p = position({ kind });
      p.held = target(p, 100_000) + off * p.q;
      p.cashUsd = -p.held * 100_000;
      await tickPosition(p, BTC, at(100_000), surface, ctx);
      expect(mem.list.filter((a) => a.type === 'rebalance')).toHaveLength(trades);
    }
  });

  it('a quiet tick only makes sure the stop is there', async () => {
    const { ctx, mem } = context();
    const p = position();
    p.held = target(p, 100_000) + 0.04 * p.q;
    p.cashUsd = -p.held * 100_000;
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(mem.types()).toEqual(['backstop']);
  });

  it('skips a trade below the minimum order', async () => {
    const { ctx, mem } = context();
    const p = position({ q: 0.0005, qInitial: 0.0005 });
    p.held = target(p, 100_000) - 0.00009;
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(mem.list.filter((a) => a.cloid !== null)).toHaveLength(0);
  });

  it('writes the action before the order and charges both fees', async () => {
    const { ctx, mem } = context();
    let seen = 0;
    ctx.exec = { ...ctx.exec, order: async (r) => ((seen = mem.list.length), paperExecutor(0.0005).order(r)) };
    const p = position();
    await trade(p, BTC, 0.01, 100_000, 'rebalance', 0.01, ctx);
    expect(seen).toBe(1);
    expect(mem.list[0]?.fill?.builderFee).toBeCloseTo(1000.2 * 0.0005, 4);
    expect(p.feesUsd).toBeCloseTo(1000.2 * 0.00095, 4);
    expect(p.pnlUsd).toBeCloseTo(-0.2 - p.feesUsd, 6);
    expect(mem.list[0]?.cloid?.slice(2, 18)).toBe('0a1b2c3d4e5f6071');
  });

  it('survives a rejected order', async () => {
    const { ctx, mem, alerts } = context();
    ctx.exec = { ...ctx.exec, order: async () => Promise.reject(new Error('rejected')) };
    const p = position();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p.held).toBe(0);
    expect(mem.list[0]?.fill?.sz).toBe(0);
    expect(alerts.some((a) => a.startsWith('order:'))).toBe(true);
  });

  it('stops hedging without volatility but keeps the floor', async () => {
    const { ctx, alerts } = context();
    const p = position({ held: 0.02, cashUsd: -2000 });
    await tickPosition(p, BTC, at(99_000), null, ctx);
    expect(p.status).toBe('open');
    expect(alerts).toContain('vol:BTC');
    await tickPosition(p, BTC, at(95_000), null, ctx);
    expect(p.closeReason).toBe('floor');
  });
});

describe('floor, shrink and stop', () => {
  it('shrinks at 70% and again at 90%, and never grows', async () => {
    const { ctx, mem } = context();
    const p = position({ held: 0.02, cashUsd: -2000 });
    await tickPosition(p, BTC, at(96_400), surface, ctx);
    expect(p.shrinks).toBe(1);
    const q1 = p.q;
    expect(q1).toBeLessThanOrEqual(0.03);
    expect(mem.types()).toContain('shrink');
    p.cashUsd -= 18;
    await tickPosition(p, BTC, at(96_400), surface, ctx);
    expect(p.shrinks).toBe(2);
    expect(p.q).toBeLessThanOrEqual(q1);
  });

  it('closes at 97% of the budget', async () => {
    const { ctx } = context();
    const p = position({ held: 0.02, cashUsd: -2000 });
    await tickPosition(p, BTC, at(95_140), surface, ctx);
    expect(p).toMatchObject({ status: 'closed', closeReason: 'floor', held: 0 });
  });

  it('paper stop closes when the price crosses it, at the price of the tick', async () => {
    const { ctx, mem } = context();
    const p = position({ held: 0.02, cashUsd: -2000, stopPx: 95_000, stopCloid: 'x' });
    await tickPosition(p, BTC, at(94_000), surface, ctx);
    expect(p).toMatchObject({ status: 'closed', closeReason: 'floor', held: 0 });
    expect(mem.types()).toContain('backstop');
    expect(p.pnlUsd).toBeLessThan(-119);
  });

  it('retries a close with a wider price and keeps closing until it is done', async () => {
    const { ctx, alerts } = context();
    const slips: number[] = [];
    let allow = false;
    const paper = paperExecutor(0.0005);
    ctx.exec = { ...paper, order: async (r) => (slips.push(r.slippage), allow ? paper.order(r) : { sz: 0, px: 0, fee: 0, builderFee: 0 }) };
    const p = position({ held: 0.02, cashUsd: -2000 });
    expect(await closePosition(p, BTC, 100_000, 'user', ctx)).toBe(false);
    expect(p.status).toBe('closing');
    expect(slips.map((x) => Number(x.toFixed(4)))).toEqual([0.003, 0.009, 0.03]);
    expect(alerts.some((a) => a.startsWith('close:'))).toBe(true);
    allow = true;
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p).toMatchObject({ status: 'closed', closeReason: 'user' });
  });

  it('closes at expiry and before the trading key ends', async () => {
    const a = context();
    const p = position({ held: 0.02, cashUsd: -2000 });
    a.clock.now = T0 + 7 * DAY;
    await tickPosition(p, BTC, at(100_500), surface, a.ctx);
    expect(p.closeReason).toBe('expiry');

    const b = context({ keyValidUntil: () => T0 + 3 * DAY });
    const r = position({ held: 0.02, cashUsd: -2000 });
    await tickPosition(r, BTC, at(100_000), surface, b.ctx);
    expect(r.closeReason).toBe('agent_expiry');
  });
});

describe('paper funding', () => {
  it('is paid once per hour, by the long when the rate is positive', async () => {
    const { ctx, clock } = context();
    const p = position({ held: 0.02, cashUsd: -2000 });
    clock.now = T0 + 2 * 3_600_000 + 5000;
    await tickPosition(p, BTC, at(100_000, { funding: 0.0001 }), null, ctx);
    expect(p.fundingUsd).toBeCloseTo(-0.4, 9);
    await tickPosition(p, BTC, at(100_000, { funding: 0.0001 }), null, ctx);
    expect(p.fundingUsd).toBeCloseTo(-0.4, 9);
  });
});

describe('reconciliation', () => {
  const hl = (over: Partial<Actual>): Executor => ({
    ...paperExecutor(0.0005),
    paper: false,
    actual: async () => ({ size: 0.02, margin: 300, liquidated: false, stopFilled: false, foreign: false, ledger: { held: 0.02, cash: -2000, fees: 1 }, funding: -0.1, ...over }),
  });
  const held = () => position({ held: 0.02, cashUsd: -2000, paper: false, feesUsd: 1, stopPx: 95_000, stopCloid: '0x1' });

  it('keeps hedging when everything matches', async () => {
    const { ctx } = context({ exec: hl({}) });
    const p = held();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p).toMatchObject({ status: 'open', fundingUsd: -0.1 });
  });

  it('a trade by hand pauses rebalancing and raises an alert', async () => {
    const { ctx, mem, alerts } = context({ exec: hl({ size: 0.05, foreign: true, ledger: { held: 0.05, cash: -5000, fees: 1 } }) });
    const p = held();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p.status).toBe('attention');
    expect(mem.list.filter((a) => a.type === 'rebalance')).toHaveLength(0);
    expect(alerts.some((a) => a.startsWith('attention:'))).toBe(true);
    // The floor still counts the real position.
    expect(p.held).toBe(0.05);
  });

  it('attention still closes at the floor', async () => {
    const { ctx } = context({ exec: hl({ size: 0.05, foreign: true, ledger: { held: 0.05, cash: -5000, fees: 1 } }) });
    const p = held();
    p.status = 'attention';
    ctx.exec = { ...ctx.exec, order: async (r) => ((ctx.exec.actual = async () => null), paperExecutor(0.0005).order(r)) };
    await tickPosition(p, BTC, at(98_000), surface, ctx);
    expect(p.closeReason).toBe('floor');
  });

  it('adopts its own fill whose answer was lost', async () => {
    const { ctx } = context({ exec: hl({ size: 0.015, ledger: { held: 0.015, cash: -1500, fees: 1 } }) });
    const p = held();
    await tickPosition(p, BTC, at(100_000), null, ctx);
    expect(p).toMatchObject({ status: 'open', held: 0.015, cashUsd: -1500 });
  });

  it('recognises a liquidation and a filled stop', async () => {
    const a = context({ exec: hl({ size: 0, liquidated: true, ledger: { held: 0, cash: -150, fees: 2 } }) });
    const p = held();
    await tickPosition(p, BTC, at(93_000), surface, a.ctx);
    expect(p).toMatchObject({ status: 'closed', closeReason: 'liquidation' });
    expect(a.alerts.some((k) => k.startsWith('liq:'))).toBe(true);

    const b = context({ exec: hl({ size: 0, stopFilled: true, ledger: { held: 0, cash: -99, fees: 1 } }) });
    const r = held();
    await tickPosition(r, BTC, at(94_900), surface, b.ctx);
    expect(r).toMatchObject({ status: 'closed', closeReason: 'floor', pnlUsd: -100.1 });
  });

  it('takes every stop off the exchange when a fill closed the position', async () => {
    for (const how of [{ stopFilled: true }, { liquidated: true }]) {
      const removed: (number | null)[] = [];
      const { ctx } = context({ exec: { ...hl({ size: 0, ledger: { held: 0, cash: -99, fees: 1 }, ...how }), setStop: async (_p, _m, px) => (removed.push(px), null) } });
      const p = held();
      await tickPosition(p, BTC, at(94_900), surface, ctx);
      expect(p).toMatchObject({ status: 'closed', stopCloid: null, stopPx: null });
      expect(removed).toEqual([null]);
    }
  });

  it('a close looks for stops even when none is on record', async () => {
    const removed: (number | null)[] = [];
    const { ctx } = context({ exec: { ...paperExecutor(0.0005), setStop: async (_p, _m, px) => (removed.push(px), null) } });
    await closePosition(position({ held: 0.02, cashUsd: -2000, stopCloid: null, stopPx: null }), BTC, 100_000, 'user', ctx);
    expect(removed).toEqual([null]);
  });

  it('a close tries again to remove the stop, then tells the operator', async () => {
    const run = async (failures: number) => {
      let n = 0;
      const c = context({ exec: { ...paperExecutor(0.0005), setStop: async () => { if (n++ < failures) throw new Error('HTTP 502'); return null; } } });
      const p = position({ held: 0.02, cashUsd: -2000, stopCloid: '0x1', stopPx: 95_000 });
      await closePosition(p, BTC, 100_000, 'user', c.ctx);
      expect(p.status).toBe('closed');
      return c.alerts;
    };
    expect(await run(2)).toEqual([]);
    expect(await run(99)).toEqual([expect.stringMatching(/^stop:/)]);
  });

  it('resync accepts the position as it is', async () => {
    const { ctx } = context({ exec: hl({ size: 0.05, ledger: { held: 0.05, cash: -5000, fees: 3 } }) });
    const p = held();
    p.status = 'attention';
    await resync(p, BTC, 100_000, ctx);
    expect(p).toMatchObject({ status: 'open', held: 0.05, feesUsd: 3, note: null });
    expect(p.resyncAt?.getTime()).toBe(T0);
  });
});

describe('how often Hyperliquid is asked', () => {
  const quiet = (over: Partial<Actual> = {}) => {
    const depths: string[] = [];
    const a: Actual = { size: 0.02, margin: 300, liquidated: false, stopFilled: false, foreign: false, ledger: { held: 0.02, cash: -2000, fees: 1 }, funding: 0, ...over };
    const orders: number[] = [];
    const exec: Executor = { ...paperExecutor(0.0005), paper: false, actual: async (_p, _m, d) => (depths.push(d ?? 'cached'), a), order: async (r) => (orders.push(r.sz), paperExecutor(0).order(r)) };
    return { exec, depths, orders, a };
  };
  /** In the band and a stop in place: nothing to do. */
  const calm = () => {
    const p = position({ paper: false, stopPx: 95_000, stopCloid: '0x1', feesUsd: 1 });
    p.held = 0.02;
    p.cashUsd = -2000;
    p.q = 0.02 / (target(position(), 100_000) / 0.03);
    return p;
  };

  it('a calm position is compared every two minutes, not on every tick', async () => {
    const { exec, depths } = quiet();
    const { ctx, clock } = context({ exec });
    const p = calm();
    for (let n = 0; n < 80; n++) {
      await tickPosition(p, BTC, at(100_000), surface, ctx);
      clock.now += 3000;
    }
    expect(depths).toEqual(['cached', 'cached']);
  });

  it('a price past the stop is looked at on every tick', async () => {
    const { exec, depths } = quiet();
    const { ctx, clock } = context({ exec });
    const p = calm();
    p.stopPx = 99_950;
    for (let n = 0; n < 3; n++) {
      await tickPosition(p, BTC, at(99_900), surface, ctx);
      clock.now += 3000;
    }
    expect(depths).toHaveLength(3);
  });

  it('a position changed by hand is not read in full again and again', async () => {
    const { exec, depths } = quiet({ size: 0.05, foreign: true, ledger: { held: 0.05, cash: -5000, fees: 1 } });
    const { ctx, clock } = context({ exec });
    const p = calm();
    for (let n = 0; n < 60; n++) {
      await tickPosition(p, BTC, at(100_000), surface, ctx);
      clock.now += 3000;
    }
    expect(p.status).toBe('attention');
    expect(depths.filter((d) => d === 'all')).toHaveLength(1);
    expect(depths.length).toBeLessThanOrEqual(5);
  });

  it('a manual change after that is noticed', async () => {
    const x = quiet({ size: 0.05, foreign: true, ledger: { held: 0.05, cash: -5000, fees: 1 } });
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    Object.assign(x.a, { size: 0.01, ledger: { held: 0.01, cash: -1000, fees: 2 } });
    clock.now += 121_000;
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    expect(p).toMatchObject({ status: 'attention', held: 0.01, cashUsd: -1000 });
  });

  it('looks before it trades, and does not trade on a position that has changed', async () => {
    const x = quiet();
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    clock.now += 20_000;
    Object.assign(x.a, { size: 0.05, foreign: true, ledger: { held: 0.05, cash: -5000, fees: 1 } });
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    expect(p.status).toBe('attention');
    expect(x.orders).toEqual([]);
  });

  it('trades by the size it has just seen', async () => {
    const x = quiet();
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    clock.now += 20_000;
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    expect(x.depths).toHaveLength(2);
    expect(x.orders).toHaveLength(1);
  });

  it('the margin follows the price between two looks', async () => {
    const x = quiet();
    const { ctx, clock } = context({ exec: x.exec });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), null, ctx);
    clock.now += 3000;
    await tickPosition(p, BTC, at(99_900), null, ctx);
    expect(p.marginUsd).toBeCloseTo(298, 6);
  });

  it('a failed look stops the hedging, not the floor and the expiry', async () => {
    const x = quiet();
    let down = false;
    const { ctx, clock } = context({ exec: { ...x.exec, actual: async (p, m, d) => (down ? Promise.reject(new Error('HTTP 429')) : x.exec.actual(p, m, d)) } });
    const p = calm();
    await tickPosition(p, BTC, at(100_000), surface, ctx);
    down = true;
    clock.now += 121_000;
    await tickPosition(p, BTC, at(103_500), surface, ctx);
    expect(x.orders).toEqual([]);
    await tickPosition(p, BTC, at(95_100), surface, ctx);
    // The order has gone out; the position is closed when Hyperliquid confirms it.
    expect(x.orders).toEqual([-0.02]);
    expect(p).toMatchObject({ status: 'closing', closeReason: 'floor', held: 0 });
    down = false;
    Object.assign(x.a, { size: 0 });
    await tickPosition(p, BTC, at(95_100), surface, ctx);
    expect(p).toMatchObject({ status: 'closed', closeReason: 'floor' });
  });

  it('a close reads the size only, and the rest is settled afterwards', async () => {
    const x = quiet();
    const owed: string[] = [];
    const { ctx, mem } = context({ exec: { ...x.exec, order: async (r) => ({ ...(await paperExecutor(0).order(r)), estimated: true }) }, owed: { order: (_p, id) => void owed.push(`order ${id}`), closed: () => void owed.push('closed') } });
    const p = calm();
    await closePosition(p, BTC, 100_000, 'user', ctx);
    expect(x.depths).toEqual(['state']);
    expect(p.status).toBe('closed');
    expect(mem.list[0]?.fill?.feePending).toBe(true);
    expect(owed).toEqual(['order 1', 'closed']);
  });

  it('a close that keeps failing is tried less often', async () => {
    const x = quiet();
    const { ctx, clock } = context({ exec: { ...x.exec, order: async (r) => (x.orders.push(r.sz), { sz: 0, px: 0, fee: 0, builderFee: 0 }) } });
    const p = calm();
    await closePosition(p, BTC, 100_000, 'user', ctx);
    for (let n = 0; n < 100; n++) {
      clock.now += 3000;
      await tickPosition(p, BTC, at(100_000), surface, ctx);
    }
    // Five minutes: 300 orders would be three per tick.
    expect(x.orders.length).toBeLessThan(60);
    expect(x.orders.length).toBeGreaterThan(30);
  });
});

describe('margin', () => {
  const short = (marginUsd: number) => position({ kind: 'down', budgetUsd: 10, held: -0.00262, cashUsd: 155.83, marginUsd });
  const asked = async (p: ReturnType<typeof position>) => {
    const { ctx } = context();
    const targets: number[] = [];
    ctx.exec = { ...ctx.exec, ensureMargin: async (_p, _m, t) => (targets.push(t), { margin: t, added: t }) };
    await topUpMargin(p, BTC, 59_483, ctx);
    return targets;
  };

  it('tops up a short whose liquidation is nearer than its stop', async () => {
    // Real numbers from the first mainnet Down: 11.8867 of margin left liquidation 52 under the stop.
    const t = await asked(short(11.8867));
    expect(t).toHaveLength(1);
    // Maintenance at the stop price: (155.85 + 10) / 80.
    expect(t[0]).toBeGreaterThan(10 + 165.8 / 80);
  });

  it('asks for a dollar of room, so a small shortfall is not skipped, and then stays quiet', async () => {
    const need = 10 + (0.00262 * 59_483 + 10) / 80;
    expect((await asked(short(need - 0.01)))[0]).toBeGreaterThan(need + 0.9);
    expect(await asked(short(need + 0.2))).toEqual([]);
  });
});
