import { optionSize, unitPrice, type Kind } from '@lanx/core';
import type { RaysInput } from '@/components/payoff/raysLayout';

/** Fixed inputs for the product cards: price at the strike, 7 days, 56% volatility, $100 budget. The mini chart shows only the shape, no numbers, drawn taller to fill the card. */
const S = 100;
const T = 7 / 365;
const SIGMA = 0.56;
const B = 100;

export function productDemo(kind: Kind): RaysInput {
  return { kind, coin: 'BTC', spot: S, strike: S, size: optionSize(B, unitPrice(kind, { S, K: S, T, sigma: SIGMA })), budget: B, sigmaSqrtT: SIGMA * Math.sqrt(T), variant: 'mini', height: 120 };
}
