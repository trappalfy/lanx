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
  hedgeNotional: number;
  /** Market maximum leverage: maintenance is half of initial at max leverage. */
  maxLeverage: number;
}

/** Isolated margin to keep so liquidation sits beyond the floor. */
export function marginTarget(i: MarginInput): number {
  return Math.max(0, i.budget - i.loss) + i.hedgeNotional / (2 * i.maxLeverage);
}
