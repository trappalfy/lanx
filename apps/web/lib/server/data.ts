import 'server-only';
import { configFromEnv, parseAllowlist, type CoreConfig, type VolSurface } from '@lanx/core';
import { engineState, eq } from '@lanx/db';
import { DEFAULT_FILTER, HL_API, loadMarkets, loadSurface, type Market } from '@lanx/feeds';
import { cached } from './cache';
import { getDb } from './db';

const hl = { baseUrl: process.env.HL_API_URL || HL_API };
const derive = { baseUrl: process.env.DERIVE_API_URL || 'https://api.derive.xyz/v3' };

export const serverConfig: CoreConfig = configFromEnv(process.env);

/** Closed test: only these accounts may open. Null is everyone. */
export const allowlist = parseAllowlist(process.env.ALLOWED_ADDRESSES);

const PUBLISHED_MS = 2 * 60_000;

/** The engine's own list, so a crowd on the site costs no Hyperliquid limit. */
async function published(): Promise<Market[] | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db.select().from(engineState).where(eq(engineState.key, 'markets'));
  const v = row?.value as { at: number; markets: Market[] } | undefined;
  if (!v || Date.now() - v.at > PUBLISHED_MS || v.markets.length === 0) return null;
  return [...v.markets].sort((a, b) => b.volume24h - a.volume24h);
}

/** Prices on screen come from the WebSocket; this is the list behind them. */
export function getMarkets(): Promise<Market[]> {
  return cached('markets', 5000, async () => {
    const own = await published().catch(() => null);
    return own ?? cached('markets-hl', getDb() ? 60_000 : 8000, () => loadMarkets({ ...DEFAULT_FILTER, minVolume24h: serverConfig.minVolume24h }, hl));
  });
}

export async function getMarket(coin: string): Promise<Market | undefined> {
  return (await getMarkets()).find((m) => m.coin === coin);
}

/** Read straight from the public APIs; used when no database is configured. */
export function getSurfaceDirect(coin: string): Promise<VolSurface> {
  return cached(`surface:${coin}`, 60_000, () => loadSurface(coin, { hl, derive, maxDays: serverConfig.agentValidDays }));
}
