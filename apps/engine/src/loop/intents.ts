import {
  checkIntent, ERR, hedgeTarget, intentTypedData, quote, roundPx, sigmaFor, sizeDrifted, tradableDelta, yearsBetween, type LanxIntent, type Quote,
} from '@lanx/core';
import { eq, intents, positions, type Db, type IntentRow, type PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';
import { recoverTypedDataAddress } from 'viem';
import type { Tick } from '../hl/feed';
import { errText, log } from '../log';
import type { VolService } from '../vol/service';
import { adopt, closePosition, placeStop, resync, topUpMargin, trade, type PosCtx } from './position';

const DAY = 86_400_000;
const STALE_MS = 15_000;
const LANDED_MS = 2000;

/** A reason the user reads as it is. */
export class Refusal extends Error {}

export interface IntentDeps {
  db: Db;
  ctx: PosCtx;
  vol: VolService;
  market: (coin: string) => Market | undefined;
  tick: (coin: string) => Tick | undefined;
  /** A price young enough to open on. */
  freshTick: (coin: string) => Promise<Tick | undefined>;
  /** Positions this engine manages. */
  book: Map<string, PositionRow>;
  /** Budgets of opens in progress, by intent. */
  reserved: Map<string, number>;
  pauseOpens: () => boolean;
  /** Live only: the account may open now. Null when everything is in place. */
  mayOpen: (user: string) => Promise<string | null>;
}

const isOpen = (p: PositionRow) => p.status !== 'closed';

export function find(book: Map<string, PositionRow>, user: string, coin: string): PositionRow | undefined {
  for (const p of book.values()) if (p.userAddress === user && p.coin === coin && isOpen(p)) return p;
  return undefined;
}

/** The signature is checked again here: the engine trusts the wallet, not the website. */
export async function verifyIntent(row: IntentRow, nowMs: number, maxAgeSec: number): Promise<LanxIntent> {
  const i = row.payload as LanxIntent;
  const bad = checkIntent(i, Math.floor(nowMs / 1000), maxAgeSec);
  if (bad) throw new Refusal(bad === 'expired' ? 'The request expired. Sign again.' : `Bad request: ${bad}.`);
  if (i.nonce !== row.nonce || i.action !== row.action || i.coin !== row.coin) throw new Refusal('Bad request.');
  const signer = await recoverTypedDataAddress({ ...intentTypedData(i, row.chainId), signature: row.signature as `0x${string}` }).catch(() => null);
  if (signer?.toLowerCase() !== row.userAddress) throw new Refusal('Signature does not match.');
  return i;
}

/** Everything that can be decided without talking to Hyperliquid. */
export function checkOpen(i: LanxIntent, user: string, m: Market, t: Tick, sigma: number, d: Pick<IntentDeps, 'book' | 'reserved' | 'pauseOpens'>, cfg: PosCtx['cfg'], now: number, keyEnds: number | null): Quote {
  if (d.pauseOpens()) throw new Refusal('New positions are paused for now. Open positions are still managed.');
  if (m.volume24h < cfg.minVolume24h || m.maxLeverage < 5 || m.marginMode === 'strictIsolated') throw new Refusal('This market is not available.');
  if (now - t.at > STALE_MS) throw new Refusal('No fresh price for this market. Try again in a moment.');
  const expiry = i.expiry * 1000;
  const latest = Math.min(now + cfg.agentValidDays * DAY, keyEnds ?? Infinity) - cfg.agentCloseDays * DAY;
  if (expiry < now + 0.95 * DAY || expiry > latest) throw new Refusal('Pick another expiry.');
  if (find(d.book, user, i.coin)) throw new Refusal(ERR.alreadyHeld(m.symbol));
  const K = Number(i.strike);
  if (roundPx(K, m.szDecimals) !== K) throw new Refusal('Pick a strike on the price grid.');
  const budget = Number(i.budget);
  const q = quote({ kind: i.kind, S: t.mark, K, T: yearsBetween(now, expiry), sigma, budget, market: m }, cfg);
  if (q.error) throw new Refusal(q.error.message);
  if (sizeDrifted(Number(i.maxSizeX), q.sizeX, cfg.maxSizeDrift)) throw new Refusal(ERR.moved);
  let total = 0;
  let open = d.reserved.size;
  for (const b of d.reserved.values()) total += b;
  for (const p of d.book.values())
    if (isOpen(p)) {
      total += p.budgetUsd;
      open++;
    }
  if (open >= cfg.maxOpenPositions) throw new Refusal(ERR.full);
  if (total + budget > cfg.maxTotalOpenBudgetUsd) throw new Refusal('The service is at its open budget limit. Try later.');
  return q;
}

async function open(row: IntentRow, i: LanxIntent, d: IntentDeps): Promise<string> {
  const { ctx } = d;
  const { cfg } = ctx;
  const m = d.market(i.coin);
  if (!m || m.dex !== i.dex) throw new Refusal('This market is not available.');
  const expiry = i.expiry * 1000;
  const price = async (reserve: boolean) => {
    const surface = await d.vol.get(i.coin);
    const t = await d.freshTick(i.coin);
    if (!t) throw new Refusal('No fresh price for this market. Try again in a moment.');
    const now = ctx.now();
    const sig = surface && sigmaFor(surface, now, Number(i.strike) / t.mark, expiry, cfg);
    if (!sig) throw new Refusal('No volatility data for this market right now.');
    const q = checkOpen(i, row.userAddress, m, t, sig.sigma, d, cfg, now, ctx.keyValidUntil(row.userAddress));
    // In the same step as the check, so two opens cannot both take the last place.
    if (reserve) d.reserved.set(row.id, Number(i.budget));
    return { t, now, sig, q };
  };
  // What costs Hyperliquid nothing comes first; the price that counts is the one after the wait.
  await price(false);
  const no = await d.mayOpen(row.userAddress);
  if (no) throw new Refusal(no);
  const { t, now, sig, q } = await price(true);

  const [p] = await d.db
    .insert(positions)
    .values({
      userAddress: row.userAddress, coin: i.coin, dex: i.dex, kind: i.kind, strike: Number(i.strike), expiry: new Date(expiry), budgetUsd: Number(i.budget),
      q: q.q, qInitial: q.q, sigmaUsed: sig.sigma, volSource: sig.source, intentSig: row.signature, intentNonce: row.nonce,
      leverage: q.leverage, paper: ctx.exec.paper, createdAt: new Date(now), lastMark: t.mark,
    })
    .onConflictDoNothing()
    .returning();
  if (!p) throw new Refusal(ERR.alreadyHeld(m.symbol));
  d.book.set(p.id, p);
  d.reserved.delete(row.id);

  const fail = async (reason: string): Promise<never> => {
    p.status = 'closed';
    p.closedAt = new Date(ctx.now());
    p.closeReason = 'admin';
    p.note = reason;
    await ctx.store.save(p);
    d.book.delete(p.id);
    throw new Refusal(reason);
  };
  try {
    await ctx.exec.prepare(p, m, q.needs);
  } catch (e) {
    const msg = errText(e);
    log('warn', 'open not prepared', { position: p.id, err: msg });
    return fail(/^(Not enough|You already)/.test(msg) ? msg : 'Hyperliquid did not accept the position settings. Try again.');
  }
  const t2 = await d.freshTick(i.coin);
  if (!t2 || ctx.now() - t2.at > STALE_MS) return fail('No fresh price for this market. Try again in a moment.');
  const S = t2.mark;
  const q2 = quote({ kind: i.kind, S, K: p.strike, T: yearsBetween(ctx.now(), expiry), sigma: sig.sigma, budget: p.budgetUsd, market: m }, cfg);
  if (q2.error || sizeDrifted(Number(i.maxSizeX), q2.sizeX, cfg.maxSizeDrift)) return fail(ERR.moved);
  const target = hedgeTarget(p.kind, p.q, { S, K: p.strike, T: yearsBetween(ctx.now(), expiry), sigma: sig.sigma });
  const delta = tradableDelta(target, S, m.szDecimals, cfg.minOrderUsd);
  // A net hedge below the minimum order needs no trade yet; Both at the money starts this way.
  const got = await trade(p, m, delta, S, 'open', target, ctx);
  if (delta !== 0 && got === 0 && !(await landed(p, m, S, ctx))) return fail('The order did not fill. Try again.');
  // Still `opening` here: the loop leaves it alone until the stop and the margin are in place.
  p.openedAt = new Date(ctx.now());
  await placeStop(p, m, S, ctx);
  await topUpMargin(p, m, S, ctx);
  p.status = 'open';
  await ctx.store.save(p);
  log('info', 'position opened', { position: p.id, coin: p.coin, kind: p.kind, budget: p.budgetUsd, sizeX: Number(q.sizeX.toFixed(2)) });
  return p.id;
}

/** An order without an answer may have filled, or may still fill: nothing is dropped before that is known. */
async function landed(p: PositionRow, m: Market, S: number, ctx: PosCtx): Promise<boolean> {
  const until = ctx.retryAt.get(`unsure:${p.id}`);
  if (until === undefined) return false;
  for (;;) {
    const last = ctx.now() >= until;
    try {
      await adopt(p, m, S, ctx);
      if (p.held !== 0) return true;
      if (last) return false;
    } catch (e) {
      log('warn', 'opening order not looked up', { position: p.id, err: errText(e) });
      // Nobody knows. It stays in the book, and the loop compares it before it does anything.
      if (last) return true;
    }
    await new Promise((r) => setTimeout(r, LANDED_MS));
  }
}

async function closeOrResync(row: IntentRow, i: LanxIntent, d: IntentDeps): Promise<string> {
  const p = find(d.book, row.userAddress, i.coin);
  if (!p) throw new Refusal('There is no open position on this market.');
  const m = d.market(i.coin);
  const t = d.tick(i.coin);
  if (!m || !t) throw new Refusal('No fresh price for this market. Try again in a moment.');
  if (i.action === 'close') await closePosition(p, m, t.mark, 'user', d.ctx);
  else if (p.status === 'attention') await resync(p, m, t.mark, d.ctx);
  return p.id;
}

/** `at` is when the engine picked the request up: a close that was in time then does not expire while it waits its turn. */
export async function handleIntent(row: IntentRow, d: IntentDeps, at: number = d.ctx.now()): Promise<void> {
  let positionId: string | null = null;
  let error: string | null = null;
  try {
    const i = await verifyIntent(row, row.action === 'open' ? d.ctx.now() : at, d.ctx.cfg.intentMaxAgeSec);
    positionId = i.action === 'open' ? await open(row, i, d) : await closeOrResync(row, i, d);
  } catch (e) {
    error = e instanceof Refusal ? e.message : 'Something went wrong. Check your positions and try again.';
    if (!(e instanceof Refusal)) log('error', 'intent failed', { intent: row.id, err: errText(e) });
  } finally {
    d.reserved.delete(row.id);
  }
  await d.db.update(intents).set({ status: error ? 'rejected' : 'done', error, positionId, doneAt: new Date() }).where(eq(intents.id, row.id));
}
