/**
 * Rehearsal of every live order path on the Hyperliquid testnet, with play money.
 * The address is fixed here: this script cannot reach mainnet.
 *
 *   pnpm rehearse           # what is missing and whether the signatures are read right
 *   pnpm rehearse --trade   # the whole list, needs a funded test wallet
 *   pnpm rehearse --trade --unified   # the same on a unified account
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ExchangeClient, HttpTransport } from '@nktkas/hyperliquid';
import { DEFAULT_CONFIG, networkOf, roundPx, roundSz, USDC_TOKEN, wire } from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import { approveAgentTypedData, approveBuilderFeeTypedData, hlInfo, loadAccount, loadAgents, loadBuilderApproval, loadMarkets, sendUserAction, type Market, type UserAction } from '@lanx/feeds';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { newCloid, newStopCloid } from '../hl/executor';
import { liveExecutor } from '../hl/live';
import { errText } from '../log';

const API = 'https://api.hyperliquid-testnet.xyz';
if (networkOf(API) !== 'Testnet') throw new Error('testnet only');
const o = { baseUrl: API };
const CHAIN = 421614;
const FEE_F = 50;
const DAY = 86_400_000;

const dir = new URL('../../../../.data/testnet/', import.meta.url);
const file = new URL('keys.json', dir);
mkdirSync(dir, { recursive: true });
type Keys = Record<'trader' | 'builder' | 'agent', `0x${string}`>;
const keys: Keys = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Keys) : { trader: generatePrivateKey(), builder: generatePrivateKey(), agent: generatePrivateKey() };
writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
const trader = privateKeyToAccount(keys.trader);
const builder = privateKeyToAccount(keys.builder);
const agent = privateKeyToAccount(keys.agent);
const user = trader.address.toLowerCase();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`, detail);
};
async function step<T>(name: string, f: () => Promise<T>): Promise<T | null> {
  try {
    return await f();
  } catch (e) {
    check(name, false, errText(e));
    return null;
  }
}
const sign = async (a: UserAction, w: PrivateKeyAccount) => sendUserAction(a, await w.signTypedData(a.typedData), API);

const exec = liveExecutor({ apiUrl: API, network: 'Testnet', cfg: DEFAULT_CONFIG, builder: builder.address, builderFeeF: FEE_F, signer: async () => agent });
const transport = new HttpTransport({ apiUrl: API, isTestnet: true });
const raw = (wallet: PrivateKeyAccount) => new ExchangeClient({ transport, wallet });

const markets = new Map((await loadMarkets({ dexes: ['xyz'], minVolume24h: 0, minLeverage: 1 }, o)).map((m) => [m.coin, m]));
const btc = markets.get('BTC') as Market;
const funds = async (a: string) => (await loadAccount(a, '', o)).freeUsdc;
console.log(`trader ${trader.address}\nbuilder ${builder.address}`);
// A transfer from the website lands on spot, which cannot back a perp in a standard account.
if (process.argv.includes('--trade')) {
  const unified = process.argv.includes('--unified');
  const had = (await loadAccount(user, '', o).catch(() => null))?.mode;
  if (had && unified !== (had === 'unified')) {
    await raw(trader).userSetAbstraction({ user, abstraction: unified ? 'unifiedAccount' : 'disabled' });
    await sleep(3000);
  }
  console.log(`account mode ${(await loadAccount(user, '', o)).mode}`);
  for (const w of [trader, builder]) {
    const { balances } = await hlInfo<{ balances: { coin: string; total: string; hold: string }[] }>({ type: 'spotClearinghouseState', user: w.address }, o);
    const usdc = balances.find((b) => b.coin === 'USDC');
    const free = usdc ? Number(usdc.total) - Number(usdc.hold) : 0;
    if (free >= 1 && (await loadAccount(w.address, '', o)).mode === 'standard') await raw(w).usdClassTransfer({ amount: wire(free), toPerp: true });
  }
}
const [tf, bf] = [await funds(user), await funds(builder.address)];
console.log(`trader ${tf} USDC, builder ${bf} USDC, BTC ${btc.mark}, ${markets.size} markets`);

function row(m: Market): PositionRow {
  return {
    id: crypto.randomUUID(), userAddress: user, coin: m.coin, dex: m.dex, kind: 'up', strike: m.mark, expiry: new Date(Date.now() + 7 * DAY), budgetUsd: 50, q: 0.001, qInitial: 0.001,
    sigmaUsed: 0.6, volSource: 'realized', shrinks: 0, status: 'open', closeReason: null, lossUsd: 0, pnlUsd: 0, feesUsd: 0, fundingUsd: 0, intentSig: null, intentNonce: null,
    openedAt: new Date(), closedAt: null, held: 0, cashUsd: 0, lastMark: null, leverage: Math.min(10, m.maxLeverage), marginUsd: 0, stopPx: null, stopCloid: null, fundingAt: 0, paper: false,
    resyncAt: null, note: null, createdAt: new Date(Date.now() - 5000),
  };
}
const size = (m: Market, usd: number) => roundSz(usd / m.mark, m.szDecimals, 'up');
const openOrders = async (dex = '') => hlInfo<{ coin: string; cloid?: string; isTrigger?: boolean; triggerPx?: string; reduceOnly?: boolean }[]>({ type: 'frontendOpenOrders', user, ...(dex ? { dex } : {}) }, o);

if (!process.argv.includes('--trade') || tf < 50 || bf < 100) {
  // Refused for want of money, but the refusal names the signer: that proves the signature was read as meant.
  const named = (e: unknown, a: string) => errText(e).toLowerCase().includes(a.toLowerCase().slice(2, 12)) || errText(e).toLowerCase().includes(a.toLowerCase());
  for (const [name, f, who] of [
    ['approveAgent', () => sign(approveAgentTypedData(CHAIN, agent.address, `lanx valid_until ${Date.now() + 90 * DAY}`, API), trader), user],
    ['approveBuilderFee', () => sign(approveBuilderFeeTypedData(CHAIN, builder.address, FEE_F / 1e5, API), trader), user],
    ['updateLeverage by the agent', () => raw(agent).updateLeverage({ asset: btc.asset, isCross: false, leverage: 10 }), agent.address],
  ] as const) {
    try {
      await f();
      check(`${name}: accepted`, true);
    } catch (e) {
      check(`${name}: refused for want of funds, signer read right`, named(e, who), errText(e));
    }
  }
  console.log(`\nTo trade: trader 200 USDC (now ${tf}), builder 120 USDC (now ${bf}). Claim on https://app.hyperliquid-testnet.xyz/drip and send there.`);
  process.exit(failed ? 1 : 0);
}

// Onboarding, as the website does it.
await step('approveAgent', async () => {
  if (!(await loadAgents(user, o)).some((a) => a.address === agent.address.toLowerCase())) await sign(approveAgentTypedData(CHAIN, agent.address, `lanx valid_until ${Date.now() + 90 * DAY}`, API), trader);
  await sleep(2000);
  const a = (await loadAgents(user, o)).find((x) => x.address === agent.address.toLowerCase());
  check('approveAgent: the key is listed with its end', !!a?.validUntil, a);
});
await step('approveBuilderFee', async () => {
  await sign(approveBuilderFeeTypedData(CHAIN, builder.address, FEE_F / 1e5, API), trader);
  await sleep(2000);
  const f = await loadBuilderApproval(user, builder.address, o);
  check('approveBuilderFee: maxBuilderFee is 50', Math.abs(f - FEE_F / 1e5) < 1e-12, f);
});

/** One full life: open, stop, margin, lost stop, close. */
async function life(m: Market): Promise<void> {
  const p = row(m);
  const n = `${m.coin}:`;
  const a0 = await loadAccount(user, m.dex, o);
  if (a0.positions.some((x) => x.coin === m.coin)) return check(`${n} no position left from an earlier run`, false, a0.positions);
  await exec.prepare(p, m, 40);
  check(`${n} prepare: isolated leverage${m.dex ? ', USDC moved between own dexes' : ''}`, true);

  const sz = size(m, 30);
  const f = await exec.order({ p, market: m, sz, mark: m.mark, reduceOnly: false, cloid: newCloid(p.id), slippage: 0.02 });
  check(`${n} order filled`, f.sz === sz, f);
  check(`${n} builder fee in the fill`, f.builderFee > 0, f.builderFee);
  p.held = f.sz;
  p.cashUsd = -f.sz * f.px;
  if (f.sz === 0) return;

  const stopPx = roundPx(m.mark * 0.8, m.szDecimals);
  p.stopCloid = await exec.setStop(p, m, stopPx);
  p.stopPx = stopPx;
  await sleep(1500);
  let list = (await openOrders(m.dex)).filter((x) => x.coin === m.coin);
  check(`${n} stop rests: trigger, reduce-only, our cloid in the list`, list.length === 1 && list[0]?.cloid === p.stopCloid && !!list[0]?.isTrigger && !!list[0]?.reduceOnly, list);

  const stray = newStopCloid(p.id);
  await raw(agent).order({ orders: [{ a: m.asset, b: false, p: wire(roundPx(m.mark * 0.6, m.szDecimals)), s: wire(p.held), r: true, t: { trigger: { isMarket: true, triggerPx: wire(roundPx(m.mark * 0.7, m.szDecimals)), tpsl: 'sl' } }, c: stray }], grouping: 'na' });
  p.stopCloid = await exec.setStop(p, m, roundPx(m.mark * 0.81, m.szDecimals));
  await sleep(1500);
  list = (await openOrders(m.dex)).filter((x) => x.coin === m.coin);
  check(`${n} a stray stop is swept with the old one`, list.length === 1 && list[0]?.cloid === p.stopCloid, list);

  await step(`${n} margin`, async () => {
    const cur = (await exec.actual(p, m, 'all'))?.margin ?? 0;
    const { margin: got } = await exec.ensureMargin(p, m, cur + 5);
    await sleep(1500);
    const now = (await exec.actual(p, m, 'all'))?.margin ?? 0;
    check(`${n} the agent adds isolated margin, leverage ${p.leverage}`, now > cur + 4, { before: cur, asked: cur + 5, got, now });
  });

  const a = await exec.actual(p, m, 'all');
  check(`${n} reconciliation: size, fills, nothing foreign`, !!a && a.size === p.held && !a.foreign && !a.stopFilled && Math.abs(a.ledger.held - a.size) < 1e-9, a);

  const half = roundSz(p.held / 2, m.szDecimals, 'down');
  if (half * m.mark >= 10) {
    await sign(approveBuilderFeeTypedData(CHAIN, builder.address, 0, API), trader);
    await sleep(61_000);
    const g = await exec.order({ p, market: m, sz: -half, mark: m.mark, reduceOnly: true, cloid: newCloid(p.id), slippage: 0.02 });
    check(`${n} with the fee approval revoked the hedge still trades, without the fee`, g.sz === -half && g.builderFee === 0, g);
    p.held = roundSz(p.held + g.sz, m.szDecimals, 'nearest');
    await sign(approveBuilderFeeTypedData(CHAIN, builder.address, FEE_F / 1e5, API), trader);
    await sleep(61_000);
  }

  // A trigger above the price fires at once, as a gap through the stop would.
  p.stopCloid = await exec.setStop(p, m, roundPx(m.mark * 1.02, m.szDecimals)).catch((e: unknown) => (console.log('     stop above the price:', errText(e)), p.stopCloid));
  // XYZ prices move rarely on the testnet, and a stop fires on a new price.
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    if ((await exec.actual(p, m, 'all'))?.size === 0) break;
  }
  const b = await exec.actual(p, m, 'all');
  if (b?.size === 0) check(`${n} a fired stop is recognised as ours`, b.stopFilled && !b.foreign, b);
  else {
    const c = await exec.order({ p, market: m, sz: -p.held, mark: m.mark, reduceOnly: true, cloid: newCloid(p.id), slippage: 0.03 });
    check(`${n} closed with a reduce-only order`, c.sz === -p.held, c);
  }
  await exec.setStop({ ...p, held: 0 }, m, null);
  await sleep(1500);
  check(`${n} nothing left on the exchange`, (await openOrders(m.dex)).every((x) => x.coin !== m.coin) && (await exec.actual(p, m, 'all'))?.size === 0);
}

/** The XYZ books on the testnet are empty, so the builder account quotes both sides with its own play money. */
async function quoted(m: Market, f: () => Promise<void>): Promise<void> {
  const c = raw(builder);
  const side = (b: boolean) => ({ a: m.asset, b, p: wire(roundPx(m.mark * (b ? 0.995 : 1.005), m.szDecimals)), s: wire(size(m, 90)), r: false, t: { limit: { tif: 'Gtc' as const } } });
  const cancel = async () => {
    const mine = await hlInfo<{ coin: string; oid: number }[]>({ type: 'frontendOpenOrders', user: builder.address, dex: m.dex }, o);
    const cancels = mine.filter((x) => x.coin === m.coin).map((x) => ({ a: m.asset, o: x.oid }));
    if (cancels.length) await c.cancel({ cancels });
  };
  // Below 100 USDC on the main dex nobody can approve the builder, so as little as possible leaves it and comes back.
  const move = async (from: string, to: string, usd: number) => {
    const amount = Math.floor(usd * 100) / 100;
    if (amount >= 1) await c.sendAsset({ destination: builder.address, sourceDex: from, destinationDex: to, token: USDC_TOKEN.Testnet, amount: wire(amount) });
  };
  await move('', m.dex, 12 - (await loadAccount(builder.address, m.dex, o)).freeUsdc);
  await c.updateLeverage({ asset: m.asset, isCross: false, leverage: Math.min(20, m.maxLeverage) });
  await cancel();
  const r = await c.order({ orders: [side(true), side(false)], grouping: 'na' });
  console.log(`     ${m.coin}: quotes`, JSON.stringify(r.response.data.statuses));
  try {
    await f();
  } finally {
    await cancel();
    await sleep(1500);
    await move(m.dex, '', (await loadAccount(builder.address, m.dex, o)).freeUsdc);
  }
}

await step('BTC', () => life(btc));
const xyz = [...markets.values()].filter((m) => m.dex === 'xyz' && m.marginMode !== 'strictIsolated').sort((a, b) => b.volume24h - a.volume24h)[0];
if (xyz)
  await step(xyz.coin, () =>
    quoted(xyz, async () => {
      // Whatever an earlier run could not close in an empty book.
      const left = (await loadAccount(user, xyz.dex, o)).positions.find((x) => x.coin === xyz.coin);
      if (left) {
        await exec.order({ p: row(xyz), market: xyz, sz: -left.size, mark: xyz.mark, reduceOnly: true, cloid: newCloid(crypto.randomUUID()), slippage: 0.02 });
        await sleep(6000);
      }
      await life(xyz);
    }),
  );

await step('a trade by hand', async () => {
  const eth = markets.get('ETH') as Market;
  const p = row(eth);
  await exec.prepare(p, eth, 30);
  const f = await exec.order({ p, market: eth, sz: size(eth, 20), mark: eth.mark, reduceOnly: false, cloid: newCloid(p.id), slippage: 0.02 });
  p.held = f.sz;
  const extra = size(eth, 15);
  await raw(trader).order({ orders: [{ a: eth.asset, b: true, p: wire(roundPx(eth.mark * 1.02, eth.szDecimals)), s: wire(extra), r: false, t: { limit: { tif: 'Ioc' } } }], grouping: 'na' });
  await sleep(2500);
  const a = await exec.actual(p, eth, 'all');
  check('ETH: a trade by hand is seen as foreign', !!a?.foreign, a);
  await exec.order({ p, market: eth, sz: -(a?.size ?? p.held), mark: eth.mark, reduceOnly: true, cloid: newCloid(p.id), slippage: 0.03 });
});

console.log(failed ? `\n${failed} checks failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
