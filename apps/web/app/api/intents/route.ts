import { recoverTypedDataAddress } from 'viem';
import { checkIntent, ERR, intentTypedData, isAllowed, quote, sigmaFor, yearsBetween, type LanxIntent } from '@lanx/core';
import { and, count, eq, gt, intents, ne, positions, sum } from '@lanx/db';
import { allowlist, getMarket, serverConfig } from '@/lib/server/data';
import { getDb } from '@/lib/server/db';
import { getEngineStatus } from '@/lib/server/engine';
import { fail, json, readJson, sessionAddress } from '@/lib/server/session';
import { getSurface } from '@/lib/server/surfaces';

const PER_MINUTE = 5;

export async function POST(req: Request) {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  const db = getDb();
  if (!db) return fail(503, 'Trading is not available yet.');
  const b = (await readJson(req)) as { intent?: LanxIntent; chainId?: number; signature?: `0x${string}` } | null;
  if (!b?.intent || !b.signature || !Number.isInteger(b.chainId)) return fail(400, 'Bad request.');
  const i = b.intent;
  const chainId = b.chainId as number;

  const bad = checkIntent(i, Math.floor(Date.now() / 1000), serverConfig.intentMaxAgeSec);
  if (bad) return fail(400, bad === 'expired' ? 'The request expired. Sign again.' : `Bad request: ${bad}.`);
  const signer = await recoverTypedDataAddress({ ...intentTypedData(i, chainId), signature: b.signature }).catch(() => null);
  if (signer?.toLowerCase() !== address) return fail(401, 'Signature does not match.');

  const [recent] = await db.select({ n: count() }).from(intents).where(and(eq(intents.userAddress, address), gt(intents.createdAt, new Date(Date.now() - 60_000))));
  if ((recent?.n ?? 0) >= PER_MINUTE) return fail(429, 'Too many requests. Try again in a minute.');

  if (i.action === 'open') {
    if (!isAllowed(allowlist, address)) return fail(403, ERR.closedTest);
    const status = await getEngineStatus();
    if (status.state === 'offline') return fail(503, 'The engine is offline. Try again later.');
    if (status.state === 'paused') return fail(503, 'New positions are paused for now. Open positions are still managed.');
    if (status.openPositions >= serverConfig.maxOpenPositions) return fail(503, ERR.full);
    const m = await getMarket(i.coin);
    if (!m) return fail(400, 'This market is not available.');
    const surface = await getSurface(i.coin);
    const now = Date.now();
    const expiry = i.expiry * 1000;
    const K = Number(i.strike);
    const sig = sigmaFor(surface, now, K / m.mark, expiry, serverConfig);
    if (!sig) return fail(503, 'No volatility data for this market right now.');
    const q = quote({ kind: i.kind, S: m.mark, K, T: yearsBetween(now, expiry), sigma: sig.sigma, budget: Number(i.budget), market: m }, serverConfig);
    if (q.error) return fail(400, q.error.message);
    // The engine compares the size with a live price; the one here may be some seconds old.
    const [total] = await db.select({ s: sum(positions.budgetUsd) }).from(positions).where(and(ne(positions.status, 'closed'), eq(positions.paper, status.mode === 'paper')));
    if (Number(total?.s ?? 0) + Number(i.budget) > serverConfig.maxTotalOpenBudgetUsd) return fail(400, 'The service is at its open budget limit. Try later.');
  }

  const [row] = await db
    .insert(intents)
    .values({ userAddress: address, action: i.action, coin: i.coin, payload: i, chainId, signature: b.signature, nonce: i.nonce })
    .onConflictDoNothing()
    .returning({ id: intents.id });
  if (!row) return fail(409, 'This request was already used.');
  return json({ id: row.id });
}
