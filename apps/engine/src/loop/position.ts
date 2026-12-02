import {
  backstopPrice, bandFor, floorHit, hedgeTarget, marginTarget, positionLoss, rebalanceDelta, roundPx, roundSz, shrinksReached, shrunkSize, sigmaFor, tradableDelta, yearsBetween,
  type ActionType, type BsInput, type CloseReason, type CoreConfig, type VolSurface,
} from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';
import type { Alert } from '../alerts';
import { newCloid, spread, type Actual, type Executor, type Fill } from '../hl/executor';
import type { Tick } from '../hl/feed';
import { errText, log } from '../log';
import type { Store } from './store';

export interface PosCtx {
  cfg: CoreConfig;
  exec: Executor;
  store: Store;
  alert: Alert;
  now: () => number;
  /** When the trading key of this account ends, unix ms; null in paper mode. */
  keyValidUntil: (user: string) => number | null;
  /** Earliest next try of something that failed, by key. */
  retryAt: Map<string, number>;
  /** When a position was last compared with Hyperliquid. */
  checkedAt: Map<string, number>;
  /** What is read from Hyperliquid later, when nobody waits: exact fees, and the last look at a closed position. */
  owed: {
    order(p: PositionRow, actionId: number, cloid: string): void;
    closed(p: PositionRow): void;
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RETRY_MS = 60_000;
/** Prices come by socket, so a calm position is compared with Hyperliquid rarely. */
const CHECK_MS = 2 * 60_000;
/** Each position has its own interval, so the looks do not stay together after a restart. */
const CHECK_SPREAD_MS = 30_000;
const CHECK_RETRY_MS = 10_000;
/** A comparison this old is good enough to trade on. */
const FRESH_MS = 10_000;
/** A close that does not go through is tried on every tick first, then less often. */
const CLOSE_TRIES = 3;
const CLOSE_WAIT_MS = 30_000;
/** An order without an answer may still reach Hyperliquid this long. */
export const UNSURE_MS = 10_000;
/** Hyperliquid lists a fill a moment after the size has changed. */
const LAG_MS = 10_000;
/** USD asked above the margin needed, so a shortfall under the smallest top-up is never left standing. */
const MARGIN_ROOM = 1;
/** Each retry of a close accepts a worse price. */
const CLOSE_SLIPPAGE = [1, 3, 10];

export function updatePnl(p: PositionRow, mark: number): number {
  p.lastMark = mark;
  p.pnlUsd = p.cashUsd + p.held * mark - p.feesUsd + p.fundingUsd;
  p.lossUsd = positionLoss({ realized: p.cashUsd, unrealized: p.held * mark, fees: p.feesUsd, funding: p.fundingUsd });
  return p.lossUsd;
}

/** One order: the action is on record before it is sent and settled after. */
export async function trade(p: PositionRow, market: Market, sz: number, mark: number, type: ActionType, target: number, ctx: PosCtx, o: { reduceOnly?: boolean; slippage?: number } = {}): Promise<number> {
  if (sz === 0) {
    await note(p, type, mark, target, ctx);
    return 0;
  }
  const cloid = newCloid(p.id);
  const id = await ctx.store.openAction({ positionId: p.id, type, markPx: mark, target, heldBefore: p.held, heldAfter: p.held, cloid });
  const f = await ctx.exec
    .order({ p, market, sz, mark, reduceOnly: o.reduceOnly ?? false, cloid, slippage: o.slippage ?? ctx.cfg.iocSlippage })
    .catch(async (e: unknown): Promise<Fill> => {
      log('warn', 'order failed', { position: p.id, type, err: errText(e) });
      await ctx.alert(`order:${p.id}`, `order rejected on ${p.coin}: ${errText(e)}`);
      return { sz: 0, px: 0, fee: 0, builderFee: 0, unsure: true };
    });
  if (f.unsure) {
    // It may have filled: look before the next one.
    ctx.checkedAt.delete(p.id);
    ctx.retryAt.set(`unsure:${p.id}`, ctx.now() + UNSURE_MS);
  } else ctx.retryAt.delete(`unsure:${p.id}`);
  if (f.sz !== 0) {
    const before = p.held;
    p.cashUsd -= f.sz * f.px;
    p.held = roundSz(p.held + f.sz, market.szDecimals, 'nearest');
    // Hyperliquid releases the margin of the part that was closed; a new side starts with its own.
    if (before !== 0 && p.held !== 0) {
      if (Math.sign(p.held) !== Math.sign(before)) p.marginUsd = Math.min(p.marginUsd, Math.abs(p.held * mark) / p.leverage);
      else if (Math.abs(p.held) < Math.abs(before)) p.marginUsd *= p.held / before;
    }
    p.feesUsd += f.fee + f.builderFee;
    updatePnl(p, mark);
  }
  const feePending = f.estimated === true && f.sz !== 0;
  await ctx.store.settle(id, { heldAfter: p.held, px: f.sz === 0 ? null : f.px, sz: f.sz, fee: f.fee, builderFee: f.builderFee, feePending }, p);
  if (feePending) ctx.owed.order(p, id, cloid);
  return f.sz;
}

async function note(p: PositionRow, type: ActionType, mark: number, target: number, ctx: PosCtx): Promise<void> {
  const id = await ctx.store.openAction({ positionId: p.id, type, markPx: mark, target, heldBefore: p.held, heldAfter: p.held, cloid: null });
  await ctx.store.settle(id, { heldAfter: p.held, px: null, sz: null, fee: 0, builderFee: 0 }, p);
}

/** Nothing of a finished position may stay on the exchange: a stop left there could hit the next one. */
async function dropStop(p: PositionRow, market: Market, ctx: PosCtx): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      await ctx.exec.setStop(p, market, null);
      break;
    } catch (e) {
      log('warn', 'stop not removed', { position: p.id, err: errText(e) });
      if (n === 3) {
        await ctx.alert(`stop:${p.id}`, `a stop order on ${p.coin} may still be open on Hyperliquid, remove it by hand: ${errText(e)}`);
        break;
      }
      await new Promise((r) => setTimeout(r, 300 * n));
    }
  }
  p.stopCloid = null;
  p.stopPx = null;
}

/** Close what is left. Stays in `closing` until the hedge is gone; the next tick tries again. */
export async function closePosition(p: PositionRow, market: Market, mark: number, reason: CloseReason, ctx: PosCtx, type: ActionType = 'close'): Promise<boolean> {
  if (p.status !== 'closing') {
    p.status = 'closing';
    p.closeReason = reason;
    await ctx.store.save(p);
  }
  // The order is reduce-only, so it goes out even when the real size cannot be read.
  const seen = await adopt(p, market, mark, ctx).then(
    () => true,
    (e: unknown) => {
      log('warn', 'position not read before the close', { position: p.id, err: errText(e) });
      return false;
    },
  );
  for (const mult of CLOSE_SLIPPAGE) {
    if (p.held === 0) break;
    await trade(p, market, -p.held, mark, type, 0, ctx, { reduceOnly: true, slippage: ctx.cfg.iocSlippage * mult });
  }
  if (p.held !== 0 || !seen) {
    const tries = (ctx.retryAt.get(`tries:${p.id}`) ?? 0) + 1;
    ctx.retryAt.set(`tries:${p.id}`, tries);
    if (tries >= CLOSE_TRIES) ctx.retryAt.set(`close:${p.id}`, ctx.now() + CLOSE_WAIT_MS);
    if (p.held !== 0) await ctx.alert(`close:${p.id}`, `could not close ${p.coin} fully, ${p.held} left`);
    return false;
  }
  for (const k of ['tries', 'close', 'stop', 'margin', 'unsure', 'fills']) ctx.retryAt.delete(`${k}:${p.id}`);
  ctx.checkedAt.delete(p.id);
  await dropStop(p, market, ctx);
  updatePnl(p, mark);
  p.status = 'closed';
  p.closedAt = new Date(ctx.now());
  await ctx.store.save(p);
  ctx.owed.closed(p);
  log('info', 'position closed', { position: p.id, coin: p.coin, kind: p.kind, reason: p.closeReason, pnl: Number(p.pnlUsd.toFixed(4)) });
  return true;
}

/** Called after every change of the hedge, so the size on the stop always matches. */
export async function placeStop(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<void> {
  const raw = backstopPrice(mark, p.held, p.budgetUsd, p.lossUsd, ctx.cfg.minOrderUsd);
  const px = raw === null ? null : roundPx(raw, market.szDecimals);
  if (px === null && p.stopPx === null) return;
  try {
    p.stopCloid = await ctx.exec.setStop(p, market, px);
    const moved = px !== p.stopPx;
    p.stopPx = px;
    ctx.retryAt.delete(`stop:${p.id}`);
    if (moved) await note(p, 'backstop', mark, px ?? 0, ctx);
  } catch (e) {
    ctx.retryAt.set(`stop:${p.id}`, ctx.now() + RETRY_MS);
    log('warn', 'stop not placed', { position: p.id, err: errText(e) });
    await ctx.alert(`stop:${p.id}`, `stop order rejected on ${p.coin}: ${errText(e)}`);
  }
}

/** `seen`: the margin on record comes from a look a moment ago. */
export async function topUpMargin(p: PositionRow, market: Market, mark: number, ctx: PosCtx, seen = false): Promise<void> {
  const key = `margin:${p.id}`;
  if (p.held === 0 || ctx.now() < (ctx.retryAt.get(key) ?? 0)) return;
  const want = marginTarget({ budget: p.budgetUsd, loss: p.lossUsd, hedgeNotional: p.held * mark, maxLeverage: market.maxLeverage });
  if (p.marginUsd >= want) return;
  try {
    const got = await ctx.exec.ensureMargin(p, market, want + Math.max(MARGIN_ROOM, want * 0.02), seen ? p.marginUsd : undefined);
    p.marginUsd = got.margin;
    if (got.added >= 0.5) await note(p, 'margin', mark, got.margin, ctx);
  } catch (e) {
    ctx.retryAt.set(key, ctx.now() + RETRY_MS);
    log('warn', 'margin not added', { position: p.id, err: errText(e) });
    await ctx.alert(key, `margin top-up failed on ${p.coin}: ${errText(e)}`);
  }
}

/** Paper funding: one payment per whole hour, at the rate in force when the hour turns. */
export function accruePaperFunding(p: PositionRow, t: Tick, now: number): void {
  const hour = Math.floor(now / HOUR) * HOUR;
  if (p.fundingAt === 0) p.fundingAt = hour;
  if (hour <= p.fundingAt) return;
  const n = Math.round((hour - p.fundingAt) / HOUR);
  p.fundingUsd -= p.held * t.oracle * t.funding * n;
  p.fundingAt = hour;
}

/** The list of fills adds up to the size. */
const explained = (market: Market, a: Actual) => Math.abs(a.ledger.held - a.size) < 10 ** -market.szDecimals / 2;

/** Take size, cash, fees and funding from Hyperliquid. */
function take(p: PositionRow, market: Market, a: Actual, mark: number): void {
  if (explained(market, a)) {
    p.cashUsd = a.ledger.cash;
    p.feesUsd = a.ledger.fees;
  } else {
    // Until the fills are listed, what changed counts at the price of now.
    p.cashUsd -= (a.size - p.held) * mark;
  }
  p.held = a.size;
  p.fundingUsd = a.funding;
  p.marginUsd = a.margin;
  updatePnl(p, mark);
}

const sameSize = (p: PositionRow, market: Market, a: Actual) => Math.abs(a.size - p.held) < 10 ** -market.szDecimals / 2;

/** The size from Hyperliquid, and everything else when it is not the one on record. */
export async function adopt(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<void> {
  const a = await ctx.exec.actual(p, market, 'state');
  if (!a) return;
  if (sameSize(p, market, a)) p.marginUsd = a.margin;
  else take(p, market, (await ctx.exec.actual(p, market, 'all')) as Actual, mark);
}

/** Compare with Hyperliquid. True when the position may be managed as usual. */
export async function reconcile(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<boolean> {
  const same = (x: Actual) => sameSize(p, market, x);
  let a = await ctx.exec.actual(p, market);
  if (!a) return true;
  const waits = `fills:${p.id}`;
  if (p.status === 'attention' && same(a) && !ctx.retryAt.has(waits)) {
    // Waits for its owner; nothing has changed since the last look.
    p.fundingUsd = a.funding;
    p.marginUsd = a.margin;
    return false;
  }
  // A cached answer may be older than our own last fill.
  if (!same(a) || a.foreign || ctx.retryAt.has(waits)) a = (await ctx.exec.actual(p, market, 'all')) as Actual;

  const clean = same(a) && !a.foreign;
  const gone = a.size === 0 && p.held !== 0;
  if (clean && p.status !== 'attention') {
    p.fundingUsd = a.funding;
    p.marginUsd = a.margin;
    return true;
  }
  const known = explained(market, a);
  if (known) ctx.retryAt.delete(waits);
  if (gone && (a.liquidated || a.stopFilled)) {
    take(p, market, a, mark);
    p.status = 'closed';
    p.closeReason = a.liquidated ? 'liquidation' : 'floor';
    p.closedAt = new Date(ctx.now());
    await dropStop(p, market, ctx);
    await note(p, a.liquidated ? 'close' : 'backstop', mark, 0, ctx);
    ctx.owed.closed(p);
    if (a.liquidated) await ctx.alert(`liq:${p.id}`, `${p.coin} position was liquidated by Hyperliquid`);
    log('info', 'position closed', { position: p.id, coin: p.coin, reason: p.closeReason });
    return false;
  }
  if (!known) {
    const since = ctx.retryAt.get(waits) ?? ctx.now();
    ctx.retryAt.set(waits, since);
    if (p.status !== 'attention' && ctx.now() - since < LAG_MS) throw new Error('the fills are not listed yet');
  }
  const ours = !a.foreign && known;
  take(p, market, a, mark);
  // Only our own fills, for example one whose answer was lost.
  if (ours && p.status !== 'attention') return true;
  if (p.status !== 'attention') {
    p.status = 'attention';
    p.note = 'changed outside Lanx';
    await ctx.store.save(p);
    await ctx.alert(`attention:${p.id}`, `${p.coin} position changed outside Lanx`);
  }
  return false;
}

/** The owner accepted the position as it is now. */
export async function resync(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<void> {
  p.resyncAt = new Date(ctx.now());
  const a = await ctx.exec.actual(p, market, 'all');
  if (a) take(p, market, a, mark);
  ctx.retryAt.delete(`fills:${p.id}`);
  p.status = 'open';
  p.note = null;
  await ctx.store.save(p);
  await placeStop(p, market, mark, ctx);
}

/** A price past the stop means the stop may have filled. */
const pastStop = (p: PositionRow, S: number): boolean => p.stopPx !== null && p.held !== 0 && (p.held > 0 ? S <= p.stopPx : S >= p.stopPx);

/** One pass over one position. The order of the checks is the order of importance. */
export async function tickPosition(p: PositionRow, market: Market, t: Tick, surface: VolSurface | null, ctx: PosCtx): Promise<void> {
  const now = ctx.now();
  const S = t.mark;

  if (p.status === 'closing') {
    if (now >= (ctx.retryAt.get(`close:${p.id}`) ?? 0)) await closePosition(p, market, S, p.closeReason ?? 'admin', ctx);
    return;
  }
  if (p.status === 'opening') return;

  if (p.lastMark !== null) p.marginUsd += p.held * (S - p.lastMark);
  if (ctx.exec.paper) {
    accruePaperFunding(p, t, now);
    // The stop sits on Hyperliquid and would have filled between ticks.
    if (pastStop(p, S)) {
      await closePosition(p, market, S, 'floor', ctx, 'backstop');
      return;
    }
  }

  let healthy = p.status !== 'attention';
  const look = async (): Promise<boolean> => {
    const held = p.held;
    try {
      healthy = await reconcile(p, market, S, ctx);
      ctx.checkedAt.set(p.id, now);
      // The size on the stop has to match what is really there.
      if (healthy && p.held !== held && p.status === 'open') await placeStop(p, market, S, ctx);
      return true;
    } catch (e) {
      log('warn', 'position not compared', { position: p.id, err: errText(e) });
      ctx.checkedAt.set(p.id, now - CHECK_MS + CHECK_RETRY_MS);
      return false;
    }
  };
  if (now - (ctx.checkedAt.get(p.id) ?? 0) >= CHECK_MS - spread(p.id, CHECK_SPREAD_MS) || pastStop(p, S)) await look();
  if ((p.status as string) === 'closed') return;
  const loss = updatePnl(p, S);

  if (now >= p.expiry.getTime()) {
    await closePosition(p, market, S, 'expiry', ctx);
    return;
  }
  const keyEnds = ctx.keyValidUntil(p.userAddress);
  if (keyEnds !== null && now >= keyEnds - ctx.cfg.agentCloseDays * DAY) {
    await closePosition(p, market, S, 'agent_expiry', ctx);
    return;
  }
  if (floorHit(loss, p.budgetUsd, ctx.cfg.floorClose)) {
    await closePosition(p, market, S, 'floor', ctx);
    return;
  }
  if (!healthy) {
    await ctx.store.save(p);
    return;
  }

  const sig = surface && sigmaFor(surface, now, p.strike / S, p.expiry.getTime(), ctx.cfg);
  if (!sig) {
    await ctx.store.save(p);
    await ctx.alert(`vol:${p.coin}`, `no volatility for ${p.coin}, hedging paused`);
    return;
  }
  const i: BsInput = { S, K: p.strike, T: yearsBetween(now, p.expiry.getTime()), sigma: sig.sigma };

  const n = shrinksReached(loss, p.budgetUsd, ctx.cfg.shrinkLevels, p.shrinks);
  const want = () => rebalanceDelta({ target: hedgeTarget(p.kind, p.q, i), held: p.held, q: p.q, mark: S, szDecimals: market.szDecimals, band: bandFor(ctx.cfg, p.kind), minOrderUsd: ctx.cfg.minOrderUsd });
  if ((n > p.shrinks || want() !== 0) && now - (ctx.checkedAt.get(p.id) ?? 0) > FRESH_MS) {
    // Never trade on a size nobody has looked at lately.
    const held = p.held;
    if (!(await look()) || !healthy || p.held !== held) {
      if ((p.status as string) !== 'closed') await ctx.store.save(p);
      return;
    }
  }
  const before = Math.abs(p.held);
  let type: ActionType = 'rebalance';
  let delta = 0;
  if (n > p.shrinks && now >= (ctx.retryAt.get(`unsure:${p.id}`) ?? 0)) {
    p.shrinks = n;
    p.q = shrunkSize(p.kind, p.q, p.budgetUsd, loss, i);
    type = 'shrink';
    // A resize brings the hedge to the new size at once, band or not.
    delta = tradableDelta(hedgeTarget(p.kind, p.q, i) - p.held, S, market.szDecimals, ctx.cfg.minOrderUsd);
    if (delta === 0) await note(p, 'shrink', S, hedgeTarget(p.kind, p.q, i), ctx);
  } else if (now >= (ctx.retryAt.get(`unsure:${p.id}`) ?? 0)) {
    delta = want();
  }
  if (delta !== 0) {
    const done = await trade(p, market, delta, S, type, hedgeTarget(p.kind, p.q, i), ctx);
    if (done !== 0) await placeStop(p, market, S, ctx);
  } else if (now >= (ctx.retryAt.get(`stop:${p.id}`) ?? (p.stopCloid === null && p.held !== 0 ? 0 : Infinity))) {
    // Missing after a restart, or refused a minute ago.
    await placeStop(p, market, S, ctx);
  }
  // An order that adds to the position brings margin of its own, so then it is read again.
  const grew = Math.abs(p.held) > before;
  await topUpMargin(p, market, S, ctx, !grew && ctx.now() - (ctx.checkedAt.get(p.id) ?? 0) <= FRESH_MS);
  await ctx.store.save(p);
}
