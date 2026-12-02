import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_CONFIG, USDC_TOKEN } from '@lanx/core';
import { signL1Action } from '@nktkas/hyperliquid/signing';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newCloid, newStopCloid, type Executor } from '../src/hl/executor';
import { Limiter } from '../src/hl/limiter';
import { liveExecutor } from '../src/hl/live';
import { BTC, T0, position } from './helpers';

/** A local stand-in for Hyperliquid. Nothing here leaves the machine. */
const BUILDER = '0x00000000000000000000000000000000000000b1' as const;
const agent = privateKeyToAccount(generatePrivateKey());
interface Action { type: string; orders?: { a: number; b: boolean; p: string; s: string; r: boolean; t: Record<string, unknown>; c: string }[]; builder?: { b: string; f: number }; [k: string]: unknown }

let server: Server;
let url = '';
let sent: Action[] = [];
let asked: string[] = [];
let bodies: { action: Action; nonce: number; signature: unknown; expiresAfter?: number }[] = [];
let info: Record<string, unknown> = {};
const DOWN = Symbol('this info request fails');
let onMargin: () => { status: number; body: unknown } = () => ok({ type: 'default' });
let onOrder: (a: Action) => { status: number; body: unknown } = () => ({ status: 200, body: {} });

const ok = (data: unknown) => ({ status: 200, body: { status: 'ok', response: data } });
const filled = (totalSz: string, avgPx: string) => ok({ type: 'order', data: { statuses: [{ filled: { totalSz, avgPx, oid: 1 } }] } });
const perp = (positions: unknown[], withdrawable = '500') => ({ withdrawable, marginSummary: { accountValue: '500' }, assetPositions: positions });
const held = (szi: string, marginUsed = '100') => ({ position: { coin: 'BTC', szi, entryPx: '100000', leverage: { type: 'isolated', value: 20 }, marginUsed, liquidationPx: '90000', unrealizedPnl: '0' } });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const b = JSON.parse(raw) as { type?: string; action?: Action };
      let out: { status: number; body: unknown };
      if (req.url === '/info') asked.push(b.type as string);
      if (req.url === '/info') out = info[b.type as string] === DOWN ? { status: 502, body: {} } : { status: 200, body: info[b.type as string] ?? null };
      else {
        const a = b.action as Action;
        sent.push(a);
        bodies.push(b as (typeof bodies)[number]);
        out = a.type === 'order' ? onOrder(a) : a.type === 'updateIsolatedMargin' ? onMargin() : ok({ type: 'default' });
        if (a.type === 'cancelByCloid') out = ok({ type: 'cancel', data: { statuses: ['success'] } });
      }
      res.writeHead(out.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

let exec: Executor;
const make = (network: 'Mainnet' | 'Testnet') => liveExecutor({ apiUrl: url, network, cfg: DEFAULT_CONFIG, builder: BUILDER, builderFeeF: 50, signer: async () => agent });
beforeEach(() => {
  sent = [];
  asked = [];
  bodies = [];
  info = { maxBuilderFee: 50, userFillsByTime: [], userFunding: [], clearinghouseState: perp([]), userAbstraction: 'default', orderStatus: { status: 'unknownOid' }, frontendOpenOrders: [] };
  onOrder = () => filled('0.01', '100010');
  onMargin = () => ok({ type: 'default' });
  exec = make('Mainnet');
});

const p = () => position({ paper: false, createdAt: new Date(T0) });
const fill = (cloid: string, over = {}) => ({ coin: 'BTC', px: '100010', sz: '0.01', side: 'B', time: T0 + 1000, fee: '0.95', builderFee: '0.5', tid: 1, cloid, ...over });

describe('live order', () => {
  it('is an IOC with the builder code, our cloid and a price inside the tolerance', async () => {
    const cloid = newCloid(p().id);
    info.userFillsByTime = [fill(cloid)];
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid, slippage: 0.003 });
    expect(sent[0]).toMatchObject({ type: 'order', grouping: 'na', builder: { b: BUILDER, f: 50 } });
    expect(sent[0]?.orders?.[0]).toEqual({ a: 0, b: true, p: '100300', s: '0.01', r: false, t: { limit: { tif: 'Ioc' } }, c: cloid });
    // Hyperliquid lists the exact fee a moment later; until then it is an estimate.
    expect(f).toEqual({ sz: 0.01, px: 100_010, fee: expect.closeTo(0.45, 2), builderFee: expect.closeTo(0.5, 2), estimated: true });
  });

  it('asks nothing of Hyperliquid after it has filled', async () => {
    const exec = liveExecutor({ apiUrl: url, network: 'Mainnet', cfg: DEFAULT_CONFIG, builder: null, builderFeeF: 0, signer: async () => agent });
    await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 });
    expect(asked).toEqual([]);
  });

  it('the exact fees are read later, with the totals of the position', async () => {
    const [a, b] = [newCloid(p().id), newCloid(p().id)];
    info.userFillsByTime = [fill(a), fill(b, { side: 'A', sz: '0.004', px: '101000', fee: '0.2', builderFee: undefined, tid: 2 })];
    info.userFunding = [{ time: T0 + 5, delta: { coin: 'BTC', usdc: '-0.2' } }];
    const l = await exec.ledger(p(), true);
    expect(l).toMatchObject({ held: expect.closeTo(0.006), cash: expect.closeTo(-1000.1 + 404), fees: expect.closeTo(1.15), funding: -0.2, foreign: false });
    expect(l?.of(a)).toMatchObject({ sz: 0.01, fee: expect.closeTo(0.45), builderFee: 0.5 });
    expect(l?.of(newCloid(p().id))).toBeNull();
  });

  it('a sell crosses down and a close is reduce-only', async () => {
    const cloid = newCloid(p().id);
    info.userFillsByTime = [fill(cloid, { side: 'A' })];
    const f = await exec.order({ p: p(), market: BTC, sz: -0.01, mark: 100_000, reduceOnly: true, cloid, slippage: 0.01 });
    expect(sent[0]?.orders?.[0]).toMatchObject({ b: false, p: '99000', r: true });
    expect(f.sz).toBe(-0.01);
  });

  it('goes out without the code when the approval is gone', async () => {
    info.maxBuilderFee = 0;
    const cloid = newCloid(p().id);
    info.userFillsByTime = [fill(cloid, { fee: '0.45', builderFee: undefined })];
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid, slippage: 0.003 });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.builder).toBeUndefined();
    expect(f.builderFee).toBe(0);
  });

  it('is sent again without the code when Hyperliquid refuses the code', async () => {
    onOrder = (a) => (a.builder ? ok({ type: 'order', data: { statuses: [{ error: 'Builder fee has not been approved.' }] } }) : filled('0.01', '100010'));
    const cloid = newCloid(p().id);
    info.userFillsByTime = [fill(cloid, { fee: '0.45', builderFee: undefined })];
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid, slippage: 0.003 });
    expect(sent.map((a) => Boolean(a.builder))).toEqual([true, false]);
    expect(f.sz).toBe(0.01);
  });

  it('without a fee there is no code and nobody is asked about an approval', async () => {
    const exec = liveExecutor({ apiUrl: url, network: 'Mainnet', cfg: DEFAULT_CONFIG, builder: null, builderFeeF: 0, signer: async () => agent });
    const cloid = newCloid(p().id);
    info.userFillsByTime = [fill(cloid, { fee: '0.45', builderFee: undefined })];
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid, slippage: 0.003 });
    expect(sent[0]?.builder).toBeUndefined();
    expect(asked).not.toContain('maxBuilderFee');
    expect(f.builderFee).toBe(0);
  });
  it('no liquidity is no fill, any other refusal is an error', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ error: 'Order could not immediately match against any resting orders. asset=0' }] } });
    const r = { p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 };
    expect((await exec.order(r)).sz).toBe(0);
    onOrder = () => ok({ type: 'order', data: { statuses: [{ error: 'Insufficient margin to place order.' }] } });
    await expect(exec.order(r)).rejects.toThrow(/Insufficient margin/);
  });

  it('a lost answer is looked up by cloid, the order is not repeated', async () => {
    onOrder = () => ({ status: 502, body: {} });
    const cloid = newCloid(p().id);
    info.orderStatus = { status: 'order', order: { status: 'filled' } };
    info.userFillsByTime = [fill(cloid)];
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid, slippage: 0.003 });
    expect(sent.filter((a) => a.type === 'order')).toHaveLength(1);
    expect(f.sz).toBe(0.01);
  });

  it('an order that says filled and is not listed yet is not called empty', async () => {
    onOrder = () => ({ status: 502, body: {} });
    info.orderStatus = { status: 'order', order: { status: 'filled' } };
    await expect(exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 })).rejects.toThrow(/not listed yet/);
  }, 20_000);

  it('an order nobody knows about may still arrive', async () => {
    onOrder = () => ({ status: 502, body: {} });
    const f = await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 });
    expect(f).toMatchObject({ sz: 0, unsure: true });
  });

  it('a key Hyperliquid does not know is reported', async () => {
    const refused: string[] = [];
    exec = liveExecutor({ apiUrl: url, network: 'Mainnet', cfg: DEFAULT_CONFIG, builder: null, builderFeeF: 0, signer: async () => agent, keyRefused: (u) => void refused.push(u) });
    onOrder = () => ({ status: 200, body: { status: 'err', response: 'User or API Wallet 0x00000000000000000000000000000000000000ab does not exist.' } });
    await expect(exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 })).rejects.toThrow();
    expect(refused).toEqual([p().userAddress]);
  });

  it('fills of the next position on the same market do not count for the closed one', async () => {
    const x = { ...p(), status: 'closed' as const, closedAt: new Date(T0 + 10_000) };
    info.userFillsByTime = [fill(newCloid(x.id), { sz: '0.02' }), fill(newCloid(x.id), { sz: '0.02', side: 'A', tid: 2, time: T0 + 9000 }), fill('0xffffffffffffffff0d00000000000000', { sz: '0.5', tid: 3, time: T0 + 30_000 })];
    expect(await exec.ledger(x)).toMatchObject({ held: 0, foreign: false });
  });
});

describe('live stop', () => {
  it('places the new stop before it cancels the old one', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    const old = newCloid(p().id);
    const x = { ...p(), held: 0.02, stopCloid: old as string | null };
    const c = await exec.setStop(x, BTC, 95_000);
    expect(sent.map((a) => a.type)).toEqual(['order', 'cancelByCloid']);
    expect(sent[0]?.orders?.[0]).toMatchObject({ b: false, s: '0.02', r: true, p: '85500', t: { trigger: { isMarket: true, triggerPx: '95000', tpsl: 'sl' } }, c });
    expect(sent[1]).toMatchObject({ cancels: [{ asset: 0, cloid: old }] });
  });
  it('a short hedge is stopped from above, and null only cancels', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    await exec.setStop({ ...p(), held: -0.02 }, BTC, 105_000);
    expect(sent[0]?.orders?.[0]).toMatchObject({ b: true, p: '115500' });
    sent = [];
    expect(await exec.setStop({ ...p(), held: 0, stopCloid: newCloid(p().id) }, BTC, null)).toBeNull();
    expect(sent.map((a) => a.type)).toEqual(['cancelByCloid']);
  });
});

describe('a stop whose answer was lost', () => {
  const LOST = { status: 502, body: {} };
  const open = (cloid: string, coin = 'BTC') => ({ coin, cloid, oid: 7 });
  const cancelled = () => sent.filter((a) => a.type === 'cancelByCloid').flatMap((a) => (a.cancels as { cloid: string }[]).map((x) => x.cloid));

  it('is kept when Hyperliquid has it, and is not sent again', async () => {
    onOrder = () => LOST;
    info.orderStatus = { status: 'order', order: { order: {}, status: 'open' } };
    const old = newStopCloid(p().id);
    const c = await exec.setStop({ ...p(), held: 0.02, stopCloid: old }, BTC, 95_000);
    expect(sent.filter((a) => a.type === 'order')).toHaveLength(1);
    expect(c).toBe(sent[0]?.orders?.[0]?.c);
    expect(cancelled()).toEqual([old]);
  });

  it('is an error when Hyperliquid does not have it, and the old stop stays', async () => {
    onOrder = () => LOST;
    await expect(exec.setStop({ ...p(), held: 0.02, stopCloid: newStopCloid(p().id) }, BTC, 95_000)).rejects.toThrow();
    expect(cancelled()).toEqual([]);
  });

  it('is removed with the next stop if it turns up later', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    const [old, stray] = [newStopCloid(p().id), newStopCloid(p().id)];
    const other = newStopCloid('ffffffff-4e5f-6071-8293-a4b5c6d7e8f9');
    info.frontendOpenOrders = [open(old), open(stray), open(other), { coin: 'BTC', oid: 9 }];
    const x = { ...p(), held: 0.02, stopCloid: old as string | null };
    const c = await exec.setStop(x, BTC, 95_000);
    expect(cancelled()).toEqual([old]);
    x.stopCloid = c;
    await expect.poll(() => cancelled().sort()).toEqual([old, stray].sort());
    expect(cancelled()).not.toContain(c);
  });

  it('the search never takes the newest stop, whose answer is still on its way', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    const x = { ...p(), held: 0.02, stopCloid: newStopCloid(p().id) };
    const first = exec.setStop(x, BTC, 95_000);
    const c = await first;
    info.frontendOpenOrders = [open(c as string)];
    await new Promise((r) => setTimeout(r, 50));
    // x.stopCloid is still the old one here.
    expect(cancelled()).not.toContain(c);
  });

  it('is removed on close even when no stop was on record', async () => {
    const stray = newStopCloid(p().id);
    info.frontendOpenOrders = [open(stray)];
    expect(await exec.setStop({ ...p(), held: 0, stopCloid: null }, BTC, null)).toBeNull();
    expect(cancelled()).toEqual([stray]);
  });

  it('the known stop still goes when the list of orders cannot be read', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    info.frontendOpenOrders = DOWN;
    const old = newStopCloid(p().id);
    await exec.setStop({ ...p(), held: 0.02, stopCloid: old }, BTC, 95_000);
    expect(cancelled()).toEqual([old]);
  });

  it('closes the position when it fills, whatever cloid is on record', async () => {
    info.userFillsByTime = [fill(newCloid(p().id)), fill(newStopCloid(p().id), { side: 'A', tid: 2, time: T0 + 2000 })];
    expect(await exec.actual({ ...p(), stopCloid: newStopCloid(p().id) }, BTC, 'all')).toMatchObject({ size: 0, stopFilled: true, foreign: false });
  });
});

describe('what the engine asks of Hyperliquid', () => {
  beforeEach(() => void (onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } })));

  it('a position opened here has no strays, so its stop is moved without reading the orders', async () => {
    await exec.prepare(p(), BTC, 100);
    asked = [];
    await exec.setStop({ ...p(), held: 0.02, stopCloid: newStopCloid(p().id) }, BTC, 95_000);
    expect(asked).not.toContain('frontendOpenOrders');
    expect(sent.map((a) => a.type)).toEqual(['updateLeverage', 'order', 'cancelByCloid']);
  });

  it('after a lost answer the orders are read once, with the next stop', async () => {
    await exec.prepare(p(), BTC, 100);
    onOrder = () => ({ status: 502, body: {} });
    await expect(exec.setStop({ ...p(), held: 0.02 }, BTC, 95_000)).rejects.toThrow();
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    asked = [];
    await exec.setStop({ ...p(), held: 0.02 }, BTC, 95_000);
    await expect.poll(() => asked).toEqual(['frontendOpenOrders']);
    await exec.setStop({ ...p(), held: 0.02 }, BTC, 95_000);
    await new Promise((r) => setTimeout(r, 30));
    expect(asked).toEqual(['frontendOpenOrders']);
  });

  it('a routine look reads the state only; fills and funding come in the background over the hour', async () => {
    info.clearinghouseState = perp([held('0.02')]);
    info.userFillsByTime = [fill(newCloid(p().id), { sz: '0.02' })];
    expect(await exec.actual(p(), BTC)).toMatchObject({ size: 0.02, foreign: false });
    expect(asked).toEqual(['clearinghouseState']);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 3_600_000 });
    await exec.actual(p(), BTC);
    vi.useRealTimers();
    await expect.poll(() => [...asked].sort()).toEqual(['clearinghouseState', 'clearinghouseState', 'userFillsByTime', 'userFunding']);
  });

  it('the state on demand is one light request', async () => {
    info.clearinghouseState = perp([held('0.02')]);
    await exec.actual(p(), BTC, 'state');
    await exec.actual(p(), BTC, 'state');
    expect(asked).toEqual(['clearinghouseState', 'clearinghouseState']);
  });

  it('an order of one account does not forget what is known about the others', async () => {
    const other = { ...p(), id: 'ffffffff-4e5f-6071-8293-a4b5c6d7e8f9', userAddress: '0x00000000000000000000000000000000000000bb' };
    await exec.actual(other, BTC);
    asked = [];
    onOrder = () => filled('0.01', '100010');
    await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 });
    await exec.actual(other, BTC);
    expect(asked.filter((x) => x === 'clearinghouseState')).toEqual([]);
  });

  it('the account mode is asked once', async () => {
    await exec.prepare(p(), BTC, 100);
    await exec.prepare(p(), BTC, 100);
    expect(asked.filter((x) => x === 'userAbstraction')).toHaveLength(1);
  });

  it('the last sweep takes off what is left and nothing else', async () => {
    const [mine, other] = [newStopCloid(p().id), newStopCloid('ffffffff-4e5f-6071-8293-a4b5c6d7e8f9')];
    info.frontendOpenOrders = [{ coin: 'BTC', cloid: mine }, { coin: 'BTC', cloid: other }, { coin: 'BTC' }];
    await exec.sweep(p(), BTC);
    expect(sent).toEqual([expect.objectContaining({ type: 'cancelByCloid', cancels: [{ asset: 0, cloid: mine }] })]);
  });

  it('every request and every action is counted, and a refusal is noticed', async () => {
    const l = new Limiter(1000);
    const exec = liveExecutor({ apiUrl: url, network: 'Mainnet', cfg: DEFAULT_CONFIG, builder: null, builderFeeF: 0, signer: async () => agent, limiter: l });
    await exec.prepare(p(), BTC, 100);
    expect(l.used()).toBe(20 + 2 + 1);
    onOrder = () => ({ status: 429, body: {} });
    await exec.order({ p: p(), market: BTC, sz: 0.01, mark: 100_000, reduceOnly: false, cloid: newCloid(p().id), slippage: 0.003 }).catch(() => {});
    expect(l.refusals(60_000)).toBe(1);
  }, 20_000);
});

describe('live account', () => {
  it('prepare sets isolated leverage and checks free USDC', async () => {
    await exec.prepare(p(), BTC, 400);
    expect(sent).toEqual([expect.objectContaining({ type: 'updateLeverage', asset: 0, isCross: false, leverage: 20 })]);
    await expect(exec.prepare(p(), BTC, 600)).rejects.toThrow('Not enough free USDC on Hyperliquid. Add $100.00 or lower the budget.');
    info.clearinghouseState = perp([held('0.01')]);
    await expect(exec.prepare(p(), BTC, 10)).rejects.toThrow(/already hold BTC/);
  });

  it('a standard account moves USDC to the XYZ dex, and only to itself', async () => {
    const x = { ...p(), dex: 'xyz', coin: 'xyz:NVDA' };
    info.clearinghouseState = perp([], '300');
    await exec.prepare(x, { ...BTC, dex: 'xyz', coin: 'xyz:NVDA', asset: 110_001 }, 400);
    expect(sent.map((a) => a.type)).toEqual(['agentSendAsset', 'updateLeverage']);
    expect(sent[0]).toMatchObject({ destination: x.userAddress, sourceDex: '', destinationDex: 'xyz', amount: '100' });
  });

  it('signs for the network it talks to', async () => {
    const x = { ...p(), dex: 'xyz', coin: 'xyz:NVDA' };
    info.clearinghouseState = perp([], '300');
    for (const network of ['Mainnet', 'Testnet'] as const) {
      sent = [];
      await make(network).prepare(x, { ...BTC, dex: 'xyz', coin: 'xyz:NVDA', asset: 110_001 }, 400);
      expect(sent[0]).toMatchObject({ type: 'agentSendAsset', token: USDC_TOKEN[network] });
      const { action, nonce, signature } = bodies.at(-1) as (typeof bodies)[number];
      expect(action.type).toBe('updateLeverage');
      expect(signature).toEqual(await signL1Action({ wallet: agent, action, nonce, isTestnet: network === 'Testnet' }));
    }
  });

  it('adds margin only for what is missing', async () => {
    info.clearinghouseState = perp([held('0.02', '80')]);
    expect(await exec.ensureMargin(p(), BTC, 125)).toMatchObject({ margin: 125 });
    expect(sent).toEqual([expect.objectContaining({ type: 'updateIsolatedMargin', asset: 0, ntli: 45_000_000 })]);
    sent = [];
    await exec.ensureMargin(p(), BTC, 70);
    expect(sent).toHaveLength(0);
    // The balances were never read: that would cost ten times as much.
    expect(new Set(asked)).toEqual(new Set(['clearinghouseState']));
  });

  it('adds what there is when Hyperliquid refuses the whole', async () => {
    let n = 0;
    onMargin = () => (n++ === 0 ? { status: 200, body: { status: 'err', response: 'Insufficient margin' } } : ok({ type: 'default' }));
    info.clearinghouseState = perp([held('0.02', '80')], '20');
    expect(await exec.ensureMargin(p(), BTC, 125)).toEqual({ margin: 100, added: 20 });
    onMargin = () => ({ status: 200, body: { status: 'err', response: 'Insufficient margin' } });
    info.clearinghouseState = perp([held('0.02', '80')], '0');
    await expect(exec.ensureMargin(p(), BTC, 125)).rejects.toThrow(/no free USDC/);
  });

  it('reads size, fills and funding', async () => {
    const x = p();
    info.clearinghouseState = perp([held('0.02')]);
    info.userFillsByTime = [fill(newCloid(x.id), { sz: '0.02' }), fill('0xff', { coin: 'ETH', tid: 2 })];
    info.userFunding = [{ time: T0 + 5, delta: { coin: 'BTC', usdc: '-0.2' } }, { time: T0 + 5, delta: { coin: 'ETH', usdc: '-9' } }];
    expect(await exec.actual(x, BTC, 'all')).toMatchObject({ size: 0.02, margin: 100, funding: -0.2, foreign: false, ledger: { held: 0.02, fees: expect.closeTo(0.95) } });
  });
});
