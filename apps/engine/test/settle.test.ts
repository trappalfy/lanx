import { describe, expect, it } from 'vitest';
import type { Executor, Fill, Settled } from '../src/hl/executor';
import { paperExecutor } from '../src/hl/paper';
import { KeyedLock } from '../src/loop/lock';
import { Settler } from '../src/loop/settle';
import { BTC, T0, memStore, position } from './helpers';

function setup(over: Partial<Settled> = {}, fills: Record<string, Fill> = {}) {
  const mem = memStore();
  const calls: string[] = [];
  const l: Settled = { held: 0.02, cash: -2000.5, fees: 0.83, funding: -0.1, foreign: false, of: (c) => fills[c] ?? null, ...over };
  const exec: Executor = {
    ...paperExecutor(0), paper: false,
    ledger: async (_p, funding) => (calls.push(`ledger${funding ? ' funding' : ''}`), l),
    sweep: async () => void calls.push('sweep'),
    forget: () => void calls.push('forget'),
  };
  const s = new Settler({ exec, store: mem.store, market: () => BTC, locks: new KeyedLock() });
  return { mem, calls, l, fills, s };
}
const act = async (mem: ReturnType<typeof memStore>, p: ReturnType<typeof position>, cloid: string) => {
  const id = await mem.store.openAction({ positionId: p.id, type: 'rebalance', markPx: 1, target: 1, heldBefore: 0, heldAfter: 0.02, cloid });
  await mem.store.settle(id, { heldAfter: 0.02, px: 1, sz: 0.02, fee: 0.9, builderFee: 0, feePending: true }, p);
  return id;
};
const live = () => position({ paper: false, held: 0.02, cashUsd: -2000, feesUsd: 0.9, lastMark: 100_000 });

describe('settling', () => {
  it('waits a little, then puts the exact fees in and drops the estimate', async () => {
    const { s, mem, calls } = setup({}, { '0xa': { sz: 0.02, px: 1, fee: 0.83, builderFee: 0 } });
    const p = live();
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    await s.step(T0 + 5_000);
    expect(calls).toEqual([]);
    await s.step(T0 + 30_000);
    expect(mem.list[0]?.fill).toMatchObject({ fee: 0.83, feePending: false });
    expect(p).toMatchObject({ feesUsd: 0.83, cashUsd: -2000.5, held: 0.02 });
    expect(p.pnlUsd).toBeCloseTo(-2000.5 + 2000 - 0.83, 6);
    expect(calls).toEqual(['ledger']);
    await s.step(T0 + 60_000);
    expect(calls).toEqual(['ledger']);
    expect(s.size).toBe(0);
  });

  it('one reading serves every order of the position', async () => {
    const f = { sz: 0.01, px: 1, fee: 0.4, builderFee: 0 };
    const { s, mem, calls } = setup({}, { '0xa': f, '0xb': f });
    const p = live();
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    s.order(p, await act(mem, p, '0xb'), '0xb', T0 + 1000);
    await s.step(T0 + 30_000);
    expect(calls).toEqual(['ledger']);
    expect(mem.list.map((x) => x.fill?.feePending)).toEqual([false, false]);
  });

  it('leaves the totals alone while the size on record is another one', async () => {
    const { s, mem } = setup({ held: 0.03 }, { '0xa': { sz: 0.02, px: 1, fee: 0.83, builderFee: 0 } });
    const p = live();
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    await s.step(T0 + 30_000);
    expect(p).toMatchObject({ feesUsd: 0.9, cashUsd: -2000 });
    expect(mem.list[0]?.fill?.fee).toBe(0.83);
  });

  it('does not take the fills of the owner for its own', async () => {
    const { s, mem } = setup({ foreign: true }, { '0xa': { sz: 0.02, px: 1, fee: 0.83, builderFee: 0 } });
    const p = live();
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    await s.step(T0 + 30_000);
    expect(p.feesUsd).toBe(0.9);
  });

  it('tries again when the fill is not listed yet, and in the end keeps the estimate', async () => {
    const { s, mem, calls } = setup();
    const p = live();
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    for (let t = T0; t < T0 + 3_600_000; t += 10_000) await s.step(t);
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.length).toBeLessThan(15);
    expect(mem.list[0]?.fill).toMatchObject({ fee: 0.9, feePending: false });
    expect(s.size).toBe(0);
  });

  it('a closed position is settled with its funding, swept and forgotten', async () => {
    const { s, mem, calls } = setup({ held: 0, cash: 12 }, { '0xa': { sz: -0.02, px: 1, fee: 0.83, builderFee: 0 } });
    const p = { ...live(), status: 'closed' as const, held: 0 };
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    s.closed(p, T0);
    await s.step(T0 + 30_000);
    expect(calls).toEqual(['ledger funding', 'sweep', 'forget']);
    expect(p).toMatchObject({ feesUsd: 0.83, cashUsd: 12, fundingUsd: -0.1 });
    expect(p.pnlUsd).toBeCloseTo(12 - 0.83 - 0.1, 6);
  });

  it('a failed reading is repeated later', async () => {
    const { s, mem, calls } = setup({}, { '0xa': { sz: 0.02, px: 1, fee: 0.83, builderFee: 0 } });
    const p = live();
    let down = true;
    const exec = (s as unknown as { d: { exec: Executor } }).d.exec;
    const ledger = exec.ledger;
    exec.ledger = async (x, f) => (down ? Promise.reject(new Error('HTTP 429')) : ledger(x, f));
    s.order(p, await act(mem, p, '0xa'), '0xa', T0);
    await s.step(T0 + 30_000);
    expect(mem.list[0]?.fill?.feePending).toBe(true);
    down = false;
    await s.step(T0 + 120_000);
    expect(mem.list[0]?.fill?.feePending).toBe(false);
    expect(calls).toEqual(['ledger']);
  });
});
