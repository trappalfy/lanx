import { roundSz } from './hl';

export interface RebalanceInput {
  target: number;
  held: number;
  q: number;
  mark: number;
  szDecimals: number;
  band: number;
  minOrderUsd: number;
}

/**
 * Signed size to trade, or 0. Trades only when the hedge is off by more than the
 * band and the rounded order is large enough for Hyperliquid.
 */
export function rebalanceDelta(i: RebalanceInput): number {
  const diff = i.target - i.held;
  if (Math.abs(diff) <= i.band * i.q) return 0;
  return tradableDelta(diff, i.mark, i.szDecimals, i.minOrderUsd);
}

/** Round to the lot and drop orders below the minimum. */
export function tradableDelta(
  diff: number,
  mark: number,
  szDecimals: number,
  minOrderUsd: number,
): number {
  const sz = roundSz(diff, szDecimals, 'nearest');
  return Math.abs(sz) * mark >= minOrderUsd ? sz : 0;
}

export interface MarginInput {
  budget: number;
  loss: number;
  /** Positive when long, negative when short. */
  hedgeNotional: number;
  /** Market maximum leverage: maintenance is half of initial at max leverage. */
  maxLeverage: number;
}

/**
 * Isolated margin to keep so liquidation sits beyond the stop. Maintenance is counted at the stop
 * price: for a short that price is higher than now, by what is left of the budget in notional.
 */
export function marginTarget(i: MarginInput): number {
  const left = Math.max(0, i.budget - i.loss);
  const notional = Math.abs(i.hedgeNotional) + (i.hedgeNotional < 0 ? left : 0);
  return left + notional / (2 * i.maxLeverage);
}
