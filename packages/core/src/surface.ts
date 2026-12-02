import type { CoreConfig } from './config';
import { yearsBetween } from './math';
import { interpolateIv, pricingVol, type IvExpiry } from './vol';
import type { VolSource } from './types';

/** Everything needed to price any strike and expiry of one market. */
export interface VolSurface {
  coin: string;
  source: VolSource;
  /** Unix ms of the data behind the surface. */
  ts: number;
  /** Realized 30d volatility; also the fallback when the chain has no answer. */
  base: number | null;
  /**
   * Implied volatilities. Strikes are stored as moneyness (strike / index) and expiry as
   * unix ms, so a listing on a slightly different index level still lines up.
   */
  chain: { expiry: number; strikes: { m: number; iv: number }[] }[];
}

export interface SigmaResult {
  sigma: number;
  base: number;
  source: VolSource;
}

/** Pricing volatility for a strike and an expiry, cushion included. */
export function sigmaFor(
  s: VolSurface,
  now: number,
  moneyness: number,
  expiry: number,
  cfg: CoreConfig,
): SigmaResult | null {
  const T = yearsBetween(now, expiry);
  if (!(T > 0)) return null;
  if (s.source === 'derive') {
    const chain: IvExpiry[] = s.chain.map((e) => ({
      T: yearsBetween(now, e.expiry),
      strikes: e.strikes.map((k) => ({ K: k.m, iv: k.iv })),
    }));
    const iv = interpolateIv(chain, moneyness, T);
    if (iv !== null) return { sigma: pricingVol(iv, cfg.volCushion, cfg.minBaseVol), base: iv, source: 'derive' };
  }
  if (s.base === null) return null;
  return { sigma: pricingVol(s.base, cfg.volCushion, cfg.minBaseVol), base: s.base, source: 'realized' };
}
