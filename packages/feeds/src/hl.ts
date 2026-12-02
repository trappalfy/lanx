import { assetId, classFromCategory, type MarketClass, type MarketSpec } from '@lanx/core';

/** The browser has no other way to learn the network; servers pass `baseUrl`. */
export const HL_API = process.env.NEXT_PUBLIC_HL_API_URL || 'https://api.hyperliquid.xyz';

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Keeps requests under the weight Hyperliquid allows per minute. */
export interface Meter {
  /** Resolves when a request of this weight may go. */
  take(weight: number): Promise<void>;
  /** What a long answer cost on top. */
  add(weight: number): void;
  /** Hyperliquid answered 429. */
  refused(): void;
}

export interface FetchOpts {
  baseUrl?: string;
  meter?: Meter;
  timeoutMs?: number;
  retries?: number;
  /** Passed through to fetch; lets the web app use its own caching. */
  init?: RequestInit;
}

async function post<T>(url: string, body: unknown, o: FetchOpts = {}): Promise<T> {
  const retries = o.retries ?? 2;
  let last: unknown;
  for (let n = 0; n <= retries; n++) {
    await o.meter?.take(infoWeight((body as { type?: unknown }).type));
    try {
      const r = await fetch(url, {
        ...o.init,
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(o.timeoutMs ?? 8000),
      });
      if (!r.ok) throw new HttpError(r.status, `HTTP ${r.status}`);
      return (await r.json()) as T;
    } catch (e) {
      last = e;
      if (e instanceof HttpError && e.status === 429) o.meter?.refused();
      if (e instanceof HttpError && e.status < 500 && e.status !== 429) break;
      await new Promise((res) => setTimeout(res, 400 * (n + 1)));
    }
  }
  throw last;
}

const LIGHT = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);

/** Weight of an info request before its answer is known. */
export const infoWeight = (type: unknown): number => (LIGHT.has(type as string) ? 2 : type === 'userRole' ? 60 : 20);

/** Long lists cost more: one per 60 candles, one per 20 fills or funding payments. */
export function answerWeight(type: unknown, answer: unknown): number {
  if (!Array.isArray(answer)) return 0;
  if (type === 'candleSnapshot') return Math.floor(answer.length / 60);
  return type === 'userFillsByTime' || type === 'userFunding' ? Math.floor(answer.length / 20) : 0;
}

/** Read-only Hyperliquid request. */
export async function hlInfo<T>(body: Record<string, unknown>, o: FetchOpts = {}): Promise<T> {
  const out = await post<T>(`${o.baseUrl ?? HL_API}/info`, body, o);
  o.meter?.add(answerWeight(body.type, out));
  return out;
}

export type MarginMode = 'cross' | 'noCross' | 'strictIsolated';

export interface Market extends MarketSpec {
  /** Ticker without the dex prefix. */
  symbol: string;
  asset: number;
  marginMode: MarginMode;
  growthMode: boolean;
  mark: number;
  oracle: number;
  mid: number | null;
  prevDay: number;
  funding: number;
  volume24h: number;
  openInterest: number;
}

interface RawMeta {
  universe: {
    name: string;
    szDecimals: number;
    maxLeverage: number;
    isDelisted?: boolean;
    marginMode?: string;
    onlyIsolated?: boolean;
    growthMode?: string;
  }[];
}
interface RawCtx {
  markPx: string;
  oraclePx: string;
  midPx: string | null;
  prevDayPx: string;
  funding: string;
  dayNtlVlm: string;
  openInterest: string;
}

export function parseMarkets(
  dex: string,
  dexIndex: number,
  raw: [RawMeta, RawCtx[]],
  categories: ReadonlyMap<string, string>,
): Market[] {
  const [meta, ctxs] = raw;
  const out: Market[] = [];
  meta.universe.forEach((u, i) => {
    const c = ctxs[i];
    if (!c || u.isDelisted) return;
    const mark = Number(c.markPx);
    if (!(mark > 0)) return;
    const marginMode: MarginMode =
      u.marginMode === 'strictIsolated' ? 'strictIsolated' : u.marginMode === 'noCross' || u.onlyIsolated ? 'noCross' : 'cross';
    out.push({
      coin: u.name,
      symbol: u.name.includes(':') ? (u.name.split(':')[1] as string) : u.name,
      dex,
      szDecimals: u.szDecimals,
      maxLeverage: u.maxLeverage,
      cls: classFromCategory(dex, categories.get(u.name)),
      category: categories.get(u.name) ?? '',
      asset: assetId(i, dexIndex),
      marginMode,
      growthMode: u.growthMode === 'enabled',
      mark,
      oracle: Number(c.oraclePx),
      mid: c.midPx === null ? null : Number(c.midPx),
      prevDay: Number(c.prevDayPx),
      funding: Number(c.funding),
      volume24h: Number(c.dayNtlVlm),
      openInterest: Number(c.openInterest) * mark,
    });
  });
  return out;
}

export interface UniverseFilter {
  /** Dexes besides the main one. */
  dexes: string[];
  /** Skip markets that trade less than this per day, USD. */
  minVolume24h: number;
  minLeverage: number;
}

export const DEFAULT_FILTER: UniverseFilter = { dexes: ['xyz'], minVolume24h: 2_000_000, minLeverage: 5 };

const STATIC_MS = 10 * 60_000;
const statics = new Map<string, { at: number; v: Promise<[({ name: string } | null)[], [string, string][]]> }>();

/** Dex order and categories change rarely and cost as much rate limit as prices do. */
function loadStatics(o: FetchOpts): Promise<[({ name: string } | null)[], [string, string][]]> {
  const key = o.baseUrl ?? HL_API;
  const c = statics.get(key);
  if (c && Date.now() - c.at < STATIC_MS) return c.v;
  const v = Promise.all([hlInfo<({ name: string } | null)[]>({ type: 'perpDexs' }, o), hlInfo<[string, string][]>({ type: 'perpCategories' }, o)]);
  statics.set(key, { at: Date.now(), v });
  v.catch(() => statics.delete(key));
  return v;
}

/** The Lanx universe: validator-operated perps plus the XYZ dex. Strictly isolated markets are skipped. */
export async function loadMarkets(filter: UniverseFilter = DEFAULT_FILTER, o: FetchOpts = {}): Promise<Market[]> {
  const [[dexs, cats], main, ...extra] = await Promise.all([
    loadStatics(o),
    hlInfo<[RawMeta, RawCtx[]]>({ type: 'metaAndAssetCtxs' }, o),
    ...filter.dexes.map((d) => hlInfo<[RawMeta, RawCtx[]]>({ type: 'metaAndAssetCtxs', dex: d }, o)),
  ]);
  const catMap = new Map(cats);
  const all = parseMarkets('', 0, main, catMap);
  filter.dexes.forEach((d, n) => {
    const idx = dexs.findIndex((x) => x?.name === d);
    const raw = extra[n];
    if (idx > 0 && raw) all.push(...parseMarkets(d, idx, raw, catMap));
  });
  return all
    .filter((m) => m.volume24h >= filter.minVolume24h && m.maxLeverage >= filter.minLeverage && m.marginMode !== 'strictIsolated')
    .sort((a, b) => b.volume24h - a.volume24h);
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export async function loadCandles(coin: string, interval: string, startTime: number, endTime: number, o: FetchOpts = {}): Promise<Candle[]> {
  const raw = await hlInfo<{ t: number; o: string; h: string; l: string; c: string; v: string }[]>(
    { type: 'candleSnapshot', req: { coin, interval, startTime, endTime } },
    o,
  );
  return raw.map((r) => ({ t: r.t, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v }));
}

export function marketTabs(): { id: MarketClass; label: string }[] {
  return [
    { id: 'crypto', label: 'Crypto' },
    { id: 'stocks', label: 'Stocks' },
    { id: 'indices', label: 'Indices' },
    { id: 'commodities', label: 'Commodities' },
  ];
}
