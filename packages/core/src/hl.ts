/** Hyperliquid number rules: 5 significant figures, `6 - szDecimals` decimals for perps. */

export const MIN_ORDER_USD = 10;
const MAX_PERP_DECIMALS = 6;
const SIG_FIGS = 5;

export type RoundMode = 'nearest' | 'up' | 'down';

function roundTo(x: number, decimals: number, mode: RoundMode): number {
  const f = 10 ** decimals;
  const v = x * f;
  // A tiny epsilon keeps values like 0.29999999999999999 on their own tick.
  const eps = Math.max(1, Math.abs(v)) * 1e-12;
  const r =
    mode === 'up' ? Math.ceil(v - eps) : mode === 'down' ? Math.floor(v + eps) : Math.round(v);
  return Number((r / f).toFixed(Math.max(0, decimals)));
}

/** Round a price to a valid perp tick. */
export function roundPx(px: number, szDecimals: number, mode: RoundMode = 'nearest'): number {
  if (!(px > 0)) return 0;
  const mag = Math.floor(Math.log10(px));
  const bySig = SIG_FIGS - 1 - mag;
  const decimals = Math.min(bySig, MAX_PERP_DECIMALS - szDecimals);
  // Integer prices are always allowed.
  return roundTo(px, Math.max(0, decimals), mode);
}

/** Round a size toward zero (default) to the market lot. */
export function roundSz(sz: number, szDecimals: number, mode: RoundMode = 'down'): number {
  const s = Math.sign(sz);
  return s * roundTo(Math.abs(sz), szDecimals, mode);
}

export function lotSize(szDecimals: number): number {
  return 10 ** -szDecimals;
}

/** Wire format: plain decimal, no trailing zeros. */
export function wire(x: number): string {
  if (!Number.isFinite(x)) throw new Error('not a finite number');
  let s = x.toFixed(8);
  s = s.replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
}

/** Asset id used in exchange actions. HIP-3 dexes are offset by their index. */
export function assetId(indexInMeta: number, dexIndex = 0): number {
  return dexIndex === 0 ? indexInMeta : 100_000 + dexIndex * 10_000 + indexInMeta;
}

/** Aggressive limit price for an IOC order. */
export function iocPx(mark: number, isBuy: boolean, slippage: number, szDecimals: number): number {
  const raw = isBuy ? mark * (1 + slippage) : mark * (1 - slippage);
  return roundPx(raw, szDecimals, isBuy ? 'up' : 'down');
}
