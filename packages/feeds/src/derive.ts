import type { FetchOpts } from './hl';

export const DERIVE_API = 'https://api.derive.xyz/v3';

/**
 * Hyperliquid market to Derive currency. Only listings that behave as the same
 * underlying; everything else is priced on realized volatility.
 */
export const DERIVE_CURRENCY: Record<string, string> = {
  BTC: 'BTC',
  ETH: 'ETH',
  SOL: 'SOL',
  HYPE: 'HYPE',
};

interface Rpc<T> {
  result?: T;
  error?: { message: string };
}

async function call<T>(method: string, params: Record<string, unknown>, o: FetchOpts): Promise<T> {
  const r = await fetch(`${o.baseUrl || DERIVE_API}/public/${method}`, {
    ...o.init,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(o.timeoutMs ?? 8000),
  });
  if (!r.ok) throw new Error(`Derive ${method} HTTP ${r.status}`);
  const j = (await r.json()) as Rpc<T>;
  if (!j.result) throw new Error(`Derive ${method}: ${j.error?.message ?? 'no result'}`);
  return j.result;
}

export interface DeriveTicker {
  /** Timestamp, ms. */
  t: number;
  /** Index price. */
  I: string;
  option_pricing: { i: string; bi: string; ai: string } | null;
}

export interface DeriveChain {
  ts: number;
  expiries: { expiry: number; strikes: { m: number; iv: number }[] }[];
}

const STALE_MS = 5 * 60_000;
const OPTION = /^([A-Z0-9]+)-(\d{8})-([0-9_]+)-([CP])$/;

/** Expiry codes (YYYYMMDD) listed for a currency, default risk universe only. */
export function expiryCodes(names: readonly string[], currency: string): string[] {
  const out = new Set<string>();
  for (const n of names) {
    const m = OPTION.exec(n);
    if (m && m[1] === currency) out.add(m[2] as string);
  }
  return [...out].sort();
}

export function expiryMs(code: string): number {
  return Date.UTC(+code.slice(0, 4), +code.slice(4, 6) - 1, +code.slice(6, 8), 8);
}

/**
 * One expiry from raw tickers. Keeps fresh quotes near the money and averages the call
 * and the put at each strike.
 */
export function parseExpiry(tickers: Record<string, DeriveTicker>, now: number): { ts: number; strikes: { m: number; iv: number }[] } {
  const acc = new Map<number, { sum: number; n: number }>();
  let ts = 0;
  for (const [name, t] of Object.entries(tickers)) {
    const m = OPTION.exec(name);
    if (!m || !t.option_pricing || now - t.t > STALE_MS) continue;
    const iv = Number(t.option_pricing.i);
    const idx = Number(t.I);
    const strike = Number((m[3] as string).replace('_', '.'));
    if (!(iv > 0.03 && iv < 5) || !(idx > 0) || !(strike > 0)) continue;
    const mny = strike / idx;
    if (mny < 0.75 || mny > 1.3) continue;
    const a = acc.get(strike) ?? { sum: 0, n: 0 };
    a.sum += iv;
    a.n += 1;
    acc.set(strike, a);
    ts = ts === 0 ? t.t : Math.min(ts, t.t);
  }
  const any = Object.values(tickers).find((t) => Number(t.I) > 0);
  const idx = any ? Number(any.I) : 0;
  const strikes = [...acc.entries()]
    .map(([k, a]) => ({ m: k / idx, iv: a.sum / a.n }))
    .sort((a, b) => a.m - b.m);
  return { ts, strikes };
}

export async function loadDeriveChain(currency: string, now: number, maxDays: number, o: FetchOpts = {}): Promise<DeriveChain | null> {
  const live = await call<string[] | { instruments: string[] }>('get_all_live_instruments', {}, o);
  const names = Array.isArray(live) ? live : live.instruments;
  const codes = expiryCodes(names, currency).filter((c) => {
    const t = expiryMs(c);
    return t - now > 2 * 3_600_000 && t - now < maxDays * 86_400_000;
  });
  const expiries: DeriveChain['expiries'] = [];
  let ts = 0;
  for (const code of codes) {
    const r = await call<{ tickers: Record<string, DeriveTicker> }>(
      'get_tickers',
      { instrument_type: 'option', currency, expiry_date: Number(code) },
      o,
    );
    const p = parseExpiry(r.tickers, now);
    if (p.strikes.length >= 3) {
      expiries.push({ expiry: expiryMs(code), strikes: p.strikes });
      ts = ts === 0 ? p.ts : Math.min(ts, p.ts);
    }
  }
  return expiries.length > 0 ? { ts, expiries } : null;
}
