import {
  backstopPrice, bandFor, floorHit, hedgeTarget, marginTarget, positionLoss, rebalanceDelta, roundPx, roundSz, shrinksReached, shrunkSize, sigmaFor, tradableDelta, yearsBetween,
  type ActionType, type BsInput, type CloseReason, type CoreConfig, type VolSurface,
} from '@lanx/core';
import type { PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';
import type { Alert } from '../alerts';
import { newCloid, type Actual, type Executor } from '../hl/executor';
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
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RETRY_MS = 60_000;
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
    .catch(async (e: unknown) => {
      log('warn', 'order failed', { position: p.id, type, err: errText(e) });
      await ctx.alert(`order:${p.id}`, `order rejected on ${p.coin}: ${errText(e)}`);
      return { sz: 0, px: 0, fee: 0, builderFee: 0 };
    });
  if (f.sz !== 0) {
    p.cashUsd -= f.sz * f.px;
    p.held = roundSz(p.held + f.sz, market.szDecimals, 'nearest');
    p.feesUsd += f.fee + f.builderFee;
    updatePnl(p, mark);
  }
  await ctx.store.settle(id, { heldAfter: p.held, px: f.sz === 0 ? null : f.px, sz: f.sz, fee: f.fee, builderFee: f.builderFee }, p);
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
  await adopt(p, market, mark, ctx);
  for (const mult of CLOSE_SLIPPAGE) {
    if (p.held === 0) break;
    await trade(p, market, -p.held, mark, type, 0, ctx, { reduceOnly: true, slippage: ctx.cfg.iocSlippage * mult });
  }
  if (p.held !== 0) {
    await ctx.alert(`close:${p.id}`, `could not close ${p.coin} fully, ${p.held} left`);
    return false;
  }
  await dropStop(p, market, ctx);
  updatePnl(p, mark);
  p.status = 'closed';
  p.closedAt = new Date(ctx.now());
  await ctx.store.save(p);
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

export async function topUpMargin(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<void> {
  const key = `margin:${p.id}`;
  if (p.held === 0 || ctx.now() < (ctx.retryAt.get(key) ?? 0)) return;
  const want = marginTarget({ budget: p.budgetUsd, loss: p.lossUsd, hedgeNotional: p.held * mark, maxLeverage: market.maxLeverage });
  if (p.marginUsd >= want) return;
  try {
    const got = await ctx.exec.ensureMargin(p, market, want + Math.max(MARGIN_ROOM, want * 0.02));
    if (got > p.marginUsd + 0.5) {
      p.marginUsd = got;
      await note(p, 'margin', mark, got, ctx);
    } else {
      p.marginUsd = got;
    }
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

/** Take size, cash, fees and funding from Hyperliquid. */
function take(p: PositionRow, a: Actual, mark: number): void {
  p.held = a.size;
  p.cashUsd = a.ledger.cash;
  p.feesUsd = a.ledger.fees;
  p.fundingUsd = a.funding;
  p.marginUsd = a.margin;
  updatePnl(p, mark);
}

async function adopt(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<void> {
  const a = await ctx.exec.actual(p, market, true);
  if (a) take(p, a, mark);
}

/** Compare with Hyperliquid. True when the position may be managed as usual. */
export async function reconcile(p: PositionRow, market: Market, mark: number, ctx: PosCtx): Promise<boolean> {
  const lot = 10 ** -market.szDecimals;
  const same = (x: Actual) => Math.abs(x.size - p.held) < lot / 2;
  let a = await ctx.exec.actual(p, market);
  if (!a) return true;
  // A cached answer may be older than our own last fill.
  if (!same(a) || a.foreign) a = (await ctx.exec.actual(p, market, true)) as Actual;

  const clean = same(a) && !a.foreign;
  const gone = a.size === 0 && p.held !== 0;
  if (clean && p.status !== 'attention') {
    p.fundingUsd = a.funding;
    p.marginUsd = a.margin;
    return true;
  }
  if (gone && (a.liquidated || a.stopFilled)) {
    take(p, a, mark);
    p.status = 'closed';
    p.closeReason = a.liquidated ? 'liquidation' : 'floor';
    p.closedAt = new Date(ctx.now());
    await dropStop(p, market, ctx);
    await note(p, a.liquidated ? 'close' : 'backstop', mark, 0, ctx);
    if (a.liquidated) await ctx.alert(`liq:${p.id}`, `${p.coin} position was liquidated by Hyperliquid`);
    log('info', 'position closed', { position: p.id, coin: p.coin, reason: p.closeReason });
    return false;
  }
  const ours = !a.foreign && Math.abs(a.ledger.held - a.size) < lot / 2;
  take(p, a, mark);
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
  await adopt(p, market, mark, ctx);
  p.status = 'open';
  p.note = null;
  await ctx.store.save(p);
  await placeStop(p, market, mark, ctx);
}

/** One pass over one position. The order of the checks is the order of importance. */
export async function tickPosition(p: PositionRow, market: Market, t: Tick, surface: VolSurface | null, ctx: PosCtx): Promise<void> {
  const now = ctx.now();
  const S = t.mark;

  if (p.status === 'closing') {
    await closePosition(p, market, S, p.closeReason ?? 'admin', ctx);
    return;
  }
  if (p.status === 'opening') return;

  if (ctx.exec.paper) {
    accruePaperFunding(p, t, now);
    if (p.lastMark !== null) p.marginUsd += p.held * (S - p.lastMark);
    // The stop sits on Hyperliquid and would have filled between ticks.
    if (p.stopPx !== null && p.held !== 0 && (p.held > 0 ? S <= p.stopPx : S >= p.stopPx)) {
      await closePosition(p, market, S, 'floor', ctx, 'backstop');
      return;
    }
  }

  const healthy = await reconcile(p, market, S, ctx);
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
  let type: ActionType = 'rebalance';
  let delta = 0;
  if (n > p.shrinks) {
    p.shrinks = n;
    p.q = shrunkSize(p.kind, p.q, p.budgetUsd, loss, i);
    type = 'shrink';
    // A resize brings the hedge to the new size at once, band or not.
    delta = tradableDelta(hedgeTarget(p.kind, p.q, i) - p.held, S, market.szDecimals, ctx.cfg.minOrderUsd);
    if (delta === 0) await note(p, 'shrink', S, hedgeTarget(p.kind, p.q, i), ctx);
  } else {
    delta = rebalanceDelta({ target: hedgeTarget(p.kind, p.q, i), held: p.held, q: p.q, mark: S, szDecimals: market.szDecimals, band: bandFor(ctx.cfg, p.kind), minOrderUsd: ctx.cfg.minOrderUsd });
  }
  if (delta !== 0) {
    const done = await trade(p, market, delta, S, type, hedgeTarget(p.kind, p.q, i), ctx);
    if (done !== 0) await placeStop(p, market, S, ctx);
  } else if (now >= (ctx.retryAt.get(`stop:${p.id}`) ?? (p.stopCloid === null && p.held !== 0 ? 0 : Infinity))) {
    // Missing after a restart, or refused a minute ago.
    await placeStop(p, market, S, ctx);
  }
  await topUpMargin(p, market, S, ctx);
  await ctx.store.save(p);
}
