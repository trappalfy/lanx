import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_CONFIG, USDC_TOKEN } from '@lanx/core';
import { signL1Action } from '@nktkas/hyperliquid/signing';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newCloid, newStopCloid, type Executor } from '../src/hl/executor';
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
        out = a.type === 'order' ? onOrder(a) : ok({ type: 'default' });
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
    expect(f).toMatchObject({ sz: 0.01, px: 100_010, fee: expect.closeTo(0.45), builderFee: 0.5 });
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
});

describe('live stop', () => {
  it('places the new stop before it cancels the old one', async () => {
    onOrder = () => ok({ type: 'order', data: { statuses: [{ resting: { oid: 5 } }] } });
    const old = newCloid(p().id);
    const x = { ...p(), held: 0.02, stopCloid: old };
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
    const c = await exec.setStop({ ...p(), held: 0.02, stopCloid: old }, BTC, 95_000);
    expect(cancelled().sort()).toEqual([old, stray].sort());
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
    expect(await exec.actual({ ...p(), stopCloid: newStopCloid(p().id) }, BTC)).toMatchObject({ size: 0, stopFilled: true, foreign: false });
  });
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
    expect(await exec.ensureMargin(p(), BTC, 125)).toBe(125);
    expect(sent).toEqual([expect.objectContaining({ type: 'updateIsolatedMargin', asset: 0, ntli: 45_000_000 })]);
    sent = [];
    await exec.ensureMargin(p(), BTC, 70);
    expect(sent).toHaveLength(0);
    info.clearinghouseState = perp([held('0.02', '80')], '0');
    await expect(exec.ensureMargin(p(), BTC, 125)).rejects.toThrow(/no free USDC/);
  });

  it('reads size, fills and funding', async () => {
    const x = p();
    info.clearinghouseState = perp([held('0.02')]);
    info.userFillsByTime = [fill(newCloid(x.id), { sz: '0.02' }), fill('0xff', { coin: 'ETH', tid: 2 })];
    info.userFunding = [{ time: T0 + 5, delta: { coin: 'BTC', usdc: '-0.2' } }, { time: T0 + 5, delta: { coin: 'ETH', usdc: '-9' } }];
    expect(await exec.actual(x, BTC)).toMatchObject({ size: 0.02, margin: 100, funding: -0.2, foreign: false, ledger: { held: 0.02, fees: expect.closeTo(0.95) } });
  });
});
