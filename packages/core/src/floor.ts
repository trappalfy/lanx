import type { Kind } from './types';
import { optionSize, unitPrice } from './product';
import type { BsInput } from './math';

export interface PnlParts {
  /** Realized perp PnL since open, before fees. */
  realized: number;
  /** Unrealized PnL at mark. */
  unrealized: number;
  /** Hyperliquid fees plus the Lanx builder fee, positive when paid. */
  fees: number;
  /** Funding, positive when received. */
  funding: number;
}

/** Total result of the position. */
export function positionPnl(p: PnlParts): number {
  return p.realized + p.unrealized - p.fees + p.funding;
}

/** Loss `L`: minus the total result. Negative when the position is in profit. */
export function positionLoss(p: PnlParts): number {
  return -positionPnl(p);
}

/** Share of the budget used, clamped to [0, 1] for display. */
export function budgetUsed(loss: number, budget: number): number {
  return Math.min(1, Math.max(0, loss / budget));
}

export function floorHit(loss: number, budget: number, floorClose: number): boolean {
  return loss >= floorClose * budget;
}

/**
 * How many shrink levels have been reached. Never goes back, and a jump over two
 * levels counts as both.
 */
export function shrinksReached(
  loss: number,
  budget: number,
  levels: readonly number[],
  done: number,
): number {
  let n = 0;
  for (const l of levels) if (loss >= l * budget) n++;
  return Math.max(done, n);
}

/** What is left of the budget buys the option again. The size never grows. */
export function shrunkSize(
  kind: Kind,
  q: number,
  budget: number,
  loss: number,
  i: BsInput,
): number {
  const left = Math.max(0, budget - loss);
  return Math.min(q, optionSize(left, unitPrice(kind, i)));
}

/**
 * Price at which the position would have lost the whole budget, or null when the
 * hedge is too small for a stop to matter.
 */
export function backstopPrice(
  S: number,
  hedge: number,
  budget: number,
  loss: number,
  minNotional: number,
): number | null {
  if (Math.abs(hedge) * S < minNotional) return null;
  const px = S - Math.max(0, budget - loss) / hedge;
  return px > 0 ? px : null;
}
