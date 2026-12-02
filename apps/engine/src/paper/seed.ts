/**
 * Paper traffic: throwaway wallets that sign real intents, so the engine runs the same path
 * as with users. Keeps every slot (market, product, tenor) filled until stopped.
 *
 *   pnpm seed
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { intentTypedData, KINDS, quote, roundPx, sigmaFor, yearsBetween, type Kind, type LanxIntent } from '@lanx/core';
import { and, connect, engineState, eq, gt, intents, ne, or, positions, volSurfaces } from '@lanx/db';
import { loadMarkets } from '@lanx/feeds';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { loadEnv } from '../env';
import { errText, log } from '../log';

const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'xyz:NVDA', 'xyz:TSLA', 'xyz:SP500', 'xyz:GOLD', 'xyz:MU'];
/** Two accounts per product: the nearest expiry that fits the size cap, and a week or more. */
const FROM_DAYS = [1, 7];
const TENORS = [1, 3, 7, 14, 30];
const BUDGET = 100;
const ROUND_MS = 60_000;
/** Share of rounds in which one random position is closed early. */
const CLOSE_CHANCE = 0.04;
const DAY = 86_400_000;

const env = loadEnv();
const { db } = connect(env.databaseUrl, 2);
const dir = new URL('../../.data/paper/', import.meta.url);
const file = new URL('wallets.json', dir);
mkdirSync(dir, { recursive: true });

interface Wallet { kind: Kind; from: number; key: `0x${string}` }
const wallets: Wallet[] = existsSync(file)
  ? (JSON.parse(readFileSync(file, 'utf8')) as Wallet[])
  : KINDS.flatMap((kind) => FROM_DAYS.map((from) => ({ kind, from, key: generatePrivateKey() })));
// These keys hold nothing and never touch Hyperliquid.
writeFileSync(file, JSON.stringify(wallets), { mode: 0o600 });

let seq = 0;
async function send(w: Wallet, i: Omit<LanxIntent, 'nonce' | 'deadline'>): Promise<void> {
  const account = privateKeyToAccount(w.key);
  const full: LanxIntent = { ...i, nonce: `${Date.now()}${(seq++ % 1000).toString().padStart(3, '0')}`, deadline: Math.floor(Date.now() / 1000) + 45 };
  const signature = await account.signTypedData(intentTypedData(full, 1));
  await db.insert(intents).values({ userAddress: account.address.toLowerCase(), action: full.action, coin: full.coin, payload: full, chainId: 1, signature, nonce: full.nonce });
}

async function round(): Promise<void> {
  const [hb] = await db.select().from(engineState).where(eq(engineState.key, 'heartbeat'));
  const h = hb?.value as { at: number; mode: string; pauseOpens: boolean } | undefined;
  if (!h || h.mode !== 'paper') throw new Error('the engine is not running in paper mode');
  if (Date.now() - h.at > 45_000 || h.pauseOpens) return;

  const markets = new Map((await loadMarkets(undefined, { baseUrl: env.hlApi })).map((m) => [m.coin, m]));
  const surfaces = new Map((await db.select().from(volSurfaces)).map((r) => [r.coin, r]));
  const open = await db.select().from(positions).where(and(ne(positions.status, 'closed'), eq(positions.paper, true)));
  const recent = await db.select().from(intents).where(and(gt(intents.createdAt, new Date(Date.now() - 60_000)), or(eq(intents.status, 'new'), eq(intents.status, 'rejected'))));

  for (const w of wallets) {
    const user = privateKeyToAccount(w.key).address.toLowerCase();
    let sent = 0;
    for (const coin of COINS) {
      const m = markets.get(coin);
      const s = surfaces.get(coin);
      if (!m || !s || Date.now() - s.updatedAt.getTime() > 70 * 60_000) continue;
      if (open.some((p) => p.userAddress === user && p.coin === coin) || recent.some((r) => r.userAddress === user && r.coin === coin)) continue;
      // A few percent of strikes away from the money as well.
      const K = roundPx(m.mark * [1, 1, 1, 0.975, 1.025][Math.floor(Math.random() * 5)]!, m.szDecimals);
      for (const days of TENORS.filter((d) => d >= w.from)) {
        const expiry = Math.ceil(Date.now() / 60_000) * 60_000 + days * DAY;
        const sig = sigmaFor(s.surface, Date.now(), K / m.mark, expiry, env.cfg);
        if (!sig) break;
        const q = quote({ kind: w.kind, S: m.mark, K, T: yearsBetween(Date.now(), expiry), sigma: sig.sigma, budget: BUDGET, market: m }, env.cfg);
        if (q.error) continue;
        await send(w, { action: 'open', coin, dex: m.dex, kind: w.kind, strike: String(K), expiry: expiry / 1000, budget: String(BUDGET), maxSizeX: q.sizeX.toFixed(6) });
        sent++;
        break;
      }
      if (sent >= 3) break;
    }
  }
  if (Math.random() < CLOSE_CHANCE && open.length > 0) {
    const p = open[Math.floor(Math.random() * open.length)]!;
    const w = wallets.find((x) => privateKeyToAccount(x.key).address.toLowerCase() === p.userAddress);
    if (w) await send(w, { action: 'close', coin: p.coin, dex: p.dex, kind: p.kind, strike: String(p.strike), expiry: Math.floor(p.expiry.getTime() / 1000), budget: String(p.budgetUsd), maxSizeX: '0' });
  }
}

for (;;) {
  await round().catch((e) => log('warn', 'seed round failed', { err: errText(e) }));
  await new Promise((r) => setTimeout(r, ROUND_MS));
}
