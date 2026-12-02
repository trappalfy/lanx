import { callPrice, d1d2, normCdf, putPrice, type BsInput } from './math';
import type { Kind } from './types';

/** Price of one unit of the product. */
export function unitPrice(kind: Kind, i: BsInput): number {
  switch (kind) {
    case 'up':
      return callPrice(i);
    case 'down':
      return putPrice(i);
    case 'both':
      return callPrice(i) + putPrice(i);
  }
}

/** Units the budget buys. */
export function optionSize(budget: number, price: number): number {
  return price > 0 ? budget / price : Infinity;
}

/** Perp position (in coins, signed) that replicates `q` units. */
export function hedgeTarget(kind: Kind, q: number, i: BsInput): number {
  const { d1 } = d1d2(i);
  switch (kind) {
    case 'up':
      return q * normCdf(d1);
    case 'down':
      return -q * normCdf(-d1);
    case 'both':
      return q * (2 * normCdf(d1) - 1);
  }
}

/** Ideal result at expiry: before replication error, fees and funding. */
export function payoffAtExpiry(kind: Kind, q: number, K: number, budget: number, x: number): number {
  switch (kind) {
    case 'up':
      return q * Math.max(x - K, 0) - budget;
    case 'down':
      return q * Math.max(K - x, 0) - budget;
    case 'both':
      return q * Math.abs(x - K) - budget;
  }
}

/** Breakeven prices at expiry, ascending. */
export function breakevens(kind: Kind, q: number, K: number, budget: number): number[] {
  const w = budget / q;
  switch (kind) {
    case 'up':
      return [K + w];
    case 'down':
      return [K - w];
    case 'both':
      return [K - w, K + w];
  }
}
