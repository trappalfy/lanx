import { keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { DEFAULT_CONFIG, intentTypedData, quote, yearsBetween, type LanxIntent } from '@lanx/core';
import type { IntentRow } from '@lanx/db';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env';
import { isOurs, isStop, newCloid, newStopCloid } from '../src/hl/executor';
import { readFills, sumFills, type HlFill } from '../src/hl/live';
import { Vault } from '../src/keys/vault';
import { sealBatch, settledRun, type LedgerAction } from '../src/ledger/batcher';
import { errText } from '../src/log';
import { makeMayOpen } from '../src/loop/access';
import { checkOpen, verifyIntent } from '../src/loop/intents';
import { KeyedLock } from '../src/loop/lock';
import { BTC, DAY, T0, at, position } from './helpers';

const KEY = Buffer.alloc(32, 7);

describe('vault', () => {
  const aad = Vault.aad('0xAA', '0xBB');
  it('opens what it sealed and hides the text', () => {
    const { blob, version } = new Vault(KEY).seal('0xsecret', aad);
    expect(blob.toString('utf8')).not.toContain('secret');
    expect(new Vault(KEY).open(blob, version, aad)).toBe('0xsecret');
  });
  it('refuses another row, another key and a changed byte', () => {
    const { blob } = new Vault(KEY).seal('x', aad);
    expect(() => new Vault(KEY).open(blob, 1, Vault.aad('0xAA', '0xCC'))).toThrow();
    expect(() => new Vault(Buffer.alloc(32, 8)).open(blob, 1, aad)).toThrow();
    blob[28] = (blob[28] as number) ^ 1;
    expect(() => new Vault(KEY).open(blob, 1, aad)).toThrow();
  });
  it('rotates', () => {
    const { blob } = new Vault(KEY, 1).seal('x', aad);
    expect(new Vault(Buffer.alloc(32, 9), 2, new Map([[1, KEY]])).open(blob, 1, aad)).toBe('x');
    expect(() => new Vault(Buffer.alloc(32, 9), 2).open(blob, 1, aad)).toThrow(/version 1/);
  });
  it('wants 32 bytes', () => expect(() => new Vault(Buffer.alloc(16))).toThrow());
});

describe('env', () => {
  const base = { DATABASE_URL: 'postgres://x' };
  it('defaults to paper', () => expect(loadEnv(base)).toMatchObject({ mode: 'paper', tickMs: 3000, pauseOpens: false, closeAll: false, builderFeeF: 50 }));
  it('reads the kill switches', () => expect(loadEnv({ ...base, ENGINE_PAUSE_OPENS: 'true', ENGINE_CLOSE_ALL: 'true' })).toMatchObject({ pauseOpens: true, closeAll: true }));
  it('live needs the master key and the builder address', () => {
    expect(() => loadEnv({ ...base, ENGINE_MODE: 'live' })).toThrow(/AGENT_KEY_ENC_KEY/);
    expect(() => loadEnv({ ...base, ENGINE_MODE: 'live', AGENT_KEY_ENC_KEY: KEY.toString('base64') })).toThrow(/BUILDER/);
    expect(() => loadEnv({ ...base, ENGINE_MODE: 'test' })).toThrow();
  });
  it('a fee of 0 is no fee, and then live needs no builder', () => {
    expect(loadEnv({ ...base, LANX_BUILDER_FEE_F: '0' })).toMatchObject({ builderFeeF: 0, builder: null });
    const live = loadEnv({ ...base, ENGINE_MODE: 'live', AGENT_KEY_ENC_KEY: KEY.toString('base64'), LANX_BUILDER_FEE_F: '0' });
    expect(live).toMatchObject({ mode: 'live', builderFeeF: 0 });
    expect(live.cfg.lanxFee).toBe(0);
    expect(loadEnv({ ...base, LANX_BUILDER_FEE_F: ' ' }).builderFeeF).toBe(50);
    for (const bad of ['x', '-1', '0.5', '101']) expect(() => loadEnv({ ...base, LANX_BUILDER_FEE_F: bad })).toThrow(/LANX_BUILDER_FEE_F/);
  });
  it('the network follows the API address', () => {
    expect(loadEnv(base).network).toBe('Mainnet');
    expect(loadEnv({ ...base, HL_API_URL: 'https://api.hyperliquid-testnet.xyz', HL_WS_URL: 'wss://api.hyperliquid-testnet.xyz/ws' }).network).toBe('Testnet');
  });
  it('prices of one network and orders of the other is refused', () => {
    expect(() => loadEnv({ ...base, HL_API_URL: 'https://api.hyperliquid-testnet.xyz' })).toThrow(/different networks/);
    expect(() => loadEnv({ ...base, HL_WS_URL: 'wss://api.hyperliquid-testnet.xyz/ws' })).toThrow(/different networks/);
  });
  it('reads the closed test list', () => {
    expect(loadEnv(base).allow).toBeNull();
    expect(() => loadEnv({ ...base, ALLOWED_ADDRESSES: '0x1' })).toThrow('ALLOWED_ADDRESSES');
  });
  it('rejects malformed secrets without printing them', () => {
    const bad = '0x' + 'ab'.repeat(31);
    expect(() => loadEnv({ ...base, LEDGER_SIGNER_KEY: bad })).toThrow(/malformed/);
    try {
      loadEnv({ ...base, LEDGER_SIGNER_KEY: bad });
    } catch (e) {
      expect(String(e)).not.toContain('abab');
    }
  });
});

describe('who may open', () => {
  const user = '0x00000000000000000000000000000000000000aa';
  const d = { live: true, allow: null as ReadonlySet<string> | null, keyWorks: () => true, feeApproved: async () => true };
  it('anyone with a key and the fee approved', async () => expect(await makeMayOpen(d)(user)).toBeNull());
  it('needs the key, then the fee', async () => {
    expect(await makeMayOpen({ ...d, keyWorks: () => false })(user)).toBe('Enable trading first.');
    expect(await makeMayOpen({ ...d, feeApproved: async () => false })(user)).toBe('Approve the Lanx fee first.');
  });
  it('a closed test refuses a wallet off the list before anything else', async () => {
    const allow = new Set(['0x00000000000000000000000000000000000000bb']);
    expect(await makeMayOpen({ ...d, allow })(user)).toMatch(/closed test/);
    expect(await makeMayOpen({ ...d, allow })('0x00000000000000000000000000000000000000BB')).toBeNull();
  });
  it('paper asks for nothing', async () => expect(await makeMayOpen({ ...d, live: false, allow: new Set(), keyWorks: () => false })(user)).toBeNull());
});

describe('logs', () => {
  it('cut anything that could be a key', () => expect(errText(new Error(`bad 0x${'a1'.repeat(32)} end`))).toBe('bad 0x[redacted] end'));
});

describe('cloid and fills', () => {
  const p = position();
  const f = (o: Partial<HlFill>): HlFill => ({ coin: 'BTC', px: '100', sz: '1', side: 'B', time: T0, fee: '0.1', tid: 1, ...o });
  it('tells our fills from others', () => {
    const c = newCloid(p.id);
    expect(c).toMatch(/^0x[0-9a-f]{32}$/);
    expect(isOurs(p.id, c)).toBe(true);
    expect(isOurs('ffffffff-4e5f-6071-8293-a4b5c6d7e8f9', c)).toBe(false);
    expect(isOurs(p.id, undefined)).toBe(false);
  });
  it('splits the builder fee out of the total', () => expect(sumFills([f({ fee: '0.15', builderFee: '0.05' }), f({ side: 'A', px: '110', sz: '0.5' })])).toMatchObject({ sz: 0.5, cash: -45, fee: expect.closeTo(0.2), builderFee: 0.05 }));
  it('foreign only after the last resync', () => {
    const list = [f({ cloid: newCloid(p.id) }), f({ time: T0 + 10, tid: 2 })];
    expect(readFills(p, list).foreign).toBe(true);
    expect(readFills({ ...p, resyncAt: new Date(T0 + 20) }, list).foreign).toBe(false);
  });
  it('liquidation is not foreign', () => expect(readFills(p, [f({ liquidation: { markPx: '1' } })])).toMatchObject({ foreign: false, liquidated: true }));
  it('a stop is told from an order by its cloid alone', () => {
    const [o, s] = [newCloid(p.id), newStopCloid(p.id)];
    expect(s).toMatch(/^0x[0-9a-f]{32}$/);
    expect([isOurs(p.id, s), isStop(p.id, s), isStop(p.id, o)]).toEqual([true, true, false]);
    expect(isStop('ffffffff-4e5f-6071-8293-a4b5c6d7e8f9', s)).toBe(false);
    expect(readFills(p, [f({ cloid: s, side: 'A' })]).stopFilled).toBe(true);
    expect(readFills(p, [f({ cloid: o, side: 'A' })]).stopFilled).toBe(false);
  });
});

describe('ledger', () => {
  const a: LedgerAction = { id: 7, position: 'p', user: '0xaa', coin: 'BTC', kind: 'up', strike: 1, expiry: 'e', budget: 20, type: 'open', ts: 't', mark: 1, target: 1, heldBefore: 0, heldAfter: 1, cloid: null, fillPx: 1.5, fillSz: 1, fee: 0.1, builderFee: 0.05 };
  it('the root is the keccak-256 of the exact file', () => {
    const { json, root } = sealBatch(3, true, new Date(T0), [a, { ...a, id: 8 }]);
    expect(root).toBe(keccak256(toBytes(json)));
    const d = JSON.parse(json) as Record<string, unknown>;
    expect(d).toMatchObject({ batch: 3, mode: 'paper', fromAction: 7, toAction: 8 });
    expect(json).not.toMatch(/sig|key|nonce/i);
  });
  it('waits for an order in flight, not for an abandoned one', () => {
    const r = (id: number, cloid: string | null, fillSz: number | null, age: number) => ({ id, cloid, fillSz, ts: new Date(T0 - age) });
    expect(settledRun([r(1, null, null, 0), r(2, 'x', null, 1000), r(3, 'y', 1, 0)], T0).map((x) => x.id)).toEqual([1]);
    expect(settledRun([r(1, 'x', null, 200_000), r(2, 'y', 1, 0)], T0)).toHaveLength(2);
  });
});

describe('lock', () => {
  it('runs one task at a time per key', async () => {
    const l = new KeyedLock();
    const out: string[] = [];
    const slow = (n: string, ms: number) => async () => {
      await new Promise((r) => setTimeout(r, ms));
      out.push(n);
    };
    await Promise.all([l.run('a', slow('1', 20)), l.run('a', slow('2', 1)), l.run('b', slow('3', 5))]);
    expect(out).toEqual(['3', '1', '2']);
    expect(l.busy('a')).toBe(false);
  });
});

describe('intents', () => {
  const acc = privateKeyToAccount(`0x${'11'.repeat(32)}`);
  const user = acc.address.toLowerCase();
  const expiry = T0 + 7 * DAY;
  const sigma = 0.6;
  const q = quote({ kind: 'up', S: 100_000, K: 100_000, T: yearsBetween(T0, expiry), sigma, budget: 100, market: BTC }, DEFAULT_CONFIG);
  const i: LanxIntent = { action: 'open', coin: 'BTC', dex: '', kind: 'up', strike: '100000', expiry: expiry / 1000, budget: '100', maxSizeX: q.sizeX.toFixed(6), nonce: '5', deadline: T0 / 1000 + 45 };
  const row = async (x: LanxIntent, over: Partial<IntentRow> = {}): Promise<IntentRow> => ({
    id: 'i', userAddress: user, action: x.action, coin: x.coin, payload: x, chainId: 1, signature: await acc.signTypedData(intentTypedData(x, 1)), nonce: x.nonce,
    status: 'new', error: null, positionId: null, createdAt: new Date(T0), doneAt: null, ...over,
  });
  const deps = (over = {}) => ({ book: new Map(), reserved: new Map(), pauseOpens: () => false, ...over });
  const check = (x: LanxIntent, d = deps(), keyEnds: number | null = null, mark = 100_000) => checkOpen(x, user, { ...BTC, mark }, at(mark), sigma, d, DEFAULT_CONFIG, T0, keyEnds);

  it('accepts a good signature', async () => expect(await verifyIntent(await row(i), T0, 60)).toEqual(i));
  it('refuses a stranger, an old request and a swapped payload', async () => {
    await expect(verifyIntent(await row(i, { userAddress: '0x00000000000000000000000000000000000000bb' }), T0, 60)).rejects.toThrow('Signature does not match.');
    await expect(verifyIntent(await row(i), T0 + 60_000, 60)).rejects.toThrow('expired');
    await expect(verifyIntent(await row(i, { payload: { ...i, budget: '1000' } }), T0, 60)).rejects.toThrow('Signature does not match.');
    await expect(verifyIntent(await row(i, { nonce: '6' }), T0, 60)).rejects.toThrow('Bad request.');
  });
  it('accepts the quoted size and refuses a moved one', () => {
    expect(check(i).sizeX).toBeCloseTo(q.sizeX);
    expect(() => check(i, deps(), null, 101_500)).toThrow('Price moved. Review the new size.');
  });
  it('limits come from the server', () => {
    expect(() => check(i, deps({ pauseOpens: () => true }))).toThrow(/paused/);
    expect(() => check({ ...i, budget: '5000' })).toThrow(/maximum budget/);
    expect(() => check({ ...i, budget: '5' })).toThrow(/minimum budget/);
    expect(() => check(i, deps({ book: new Map([['x', position({ userAddress: user })]]) }))).toThrow(/already hold/);
    expect(() => check(i, deps({ reserved: new Map([['r', 24_950]]) }))).toThrow(/open budget limit/);
    expect(() => check({ ...i, strike: '100000.5' })).toThrow(/price grid/);
  });
  it('a quiet market is offered only when the settings say so', () => {
    const quiet = (cfg: typeof DEFAULT_CONFIG) => checkOpen(i, user, { ...BTC, volume24h: 1_000_000 }, at(100_000), sigma, deps(), cfg, T0, null);
    expect(() => quiet(DEFAULT_CONFIG)).toThrow(/not available/);
    expect(quiet({ ...DEFAULT_CONFIG, minVolume24h: 500_000 }).error).toBeNull();
  });
  it('never opens past the end of the trading key', () => {
    expect(() => check(i, deps(), T0 + 9 * DAY)).toThrow(/another expiry/);
    expect(check(i, deps(), T0 + 10.5 * DAY).error).toBeNull();
    expect(() => check({ ...i, expiry: (T0 + 88 * DAY) / 1000 })).toThrow(/another expiry/);
  });
});
