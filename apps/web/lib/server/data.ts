import 'server-only';
import { configFromEnv, parseAllowlist, type CoreConfig, type VolSurface } from '@lanx/core';
import { DEFAULT_FILTER, HL_API, loadMarkets, loadSurface, type Market } from '@lanx/feeds';
import { cached } from './cache';

const hl = { baseUrl: process.env.HL_API_URL || HL_API };
const derive = { baseUrl: process.env.DERIVE_API_URL || 'https://api.derive.xyz/v3' };

export const serverConfig: CoreConfig = configFromEnv(process.env);

/** Closed test: only these accounts may open. Null is everyone. */
export const allowlist = parseAllowlist(process.env.ALLOWED_ADDRESSES);

export function getMarkets(): Promise<Market[]> {
  // Prices on screen come from the WebSocket; this is the list behind them.
  return cached('markets', 8000, () => loadMarkets({ ...DEFAULT_FILTER, minVolume24h: serverConfig.minVolume24h }, hl));
}

export async function getMarket(coin: string): Promise<Market | undefined> {
  return (await getMarkets()).find((m) => m.coin === coin);
}

/** Read straight from the public APIs; used when no database is configured. */
export function getSurfaceDirect(coin: string): Promise<VolSurface> {
  return cached(`surface:${coin}`, 60_000, () => loadSurface(coin, { hl, derive, maxDays: serverConfig.agentValidDays }));
}
