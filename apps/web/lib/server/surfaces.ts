import 'server-only';
import { DAY_MS, sigmaFor, type VolSource, type VolSurface } from '@lanx/core';
import type { Market } from '@lanx/feeds';
import { eq, volSurfaces } from '@lanx/db';
import { cached } from './cache';
import { getDb } from './db';
import { getSurfaceDirect, serverConfig } from './data';

export interface ListVol {
  sigma: number;
  source: VolSource;
}

/** What the engine published, so ticket and engine price alike. Direct sources only when there is no engine at all. */
export async function getSurface(coin: string): Promise<VolSurface> {
  const db = getDb();
  if (!db) return getSurfaceDirect(coin);
  const row = await cached(`surface-db:${coin}`, 15_000, async () => (await db.select().from(volSurfaces).where(eq(volSurfaces.coin, coin)))[0] ?? null);
  if (!row) throw new Error('not published yet');
  return row.surface;
}

function listVol(s: VolSurface, now: number): ListVol | null {
  const r = sigmaFor(s, now, 1, now + 7 * DAY_MS, serverConfig);
  return r ? { sigma: r.sigma, source: r.source } : null;
}

const HOUR = 3_600_000;
const list = new Map<string, { at: number; vol: ListVol | null }>();
let filling: Promise<void> | null = null;

function priority(markets: Market[]): string[] {
  const perClass = new Map<string, number>();
  const head: string[] = [];
  const tail: string[] = [];
  for (const m of markets) {
    const n = perClass.get(m.cls) ?? 0;
    perClass.set(m.cls, n + 1);
    (n < 8 ? head : tail).push(m.coin);
  }
  return [...head, ...tail];
}

async function fill(coins: string[]): Promise<void> {
  const queue = coins.filter((c) => Date.now() - (list.get(c)?.at ?? 0) > HOUR);
  const worker = async () => {
    for (let c = queue.shift(); c !== undefined; c = queue.shift()) {
      const now = Date.now();
      try {
        const s = await getSurface(c);
        list.set(c, { at: now, vol: listVol(s, now) });
      } catch {
        // Try again in five minutes.
        list.set(c, { at: now - HOUR + 5 * 60_000, vol: list.get(c)?.vol ?? null });
      }
      // One candle request weighs about 32 of the 1200 per minute Hyperliquid allows.
      await new Promise((r) => setTimeout(r, 1500));
    }
  };
  await Promise.all([worker(), worker()]);
}

/** Without a database filled in the background, biggest markets of every class first. */
export async function getBaseVols(markets: Market[]): Promise<Record<string, ListVol>> {
  const db = getDb();
  if (db) {
    return cached('vols-db', 60_000, async () => {
      const now = Date.now();
      const out: Record<string, ListVol> = {};
      for (const r of await db.select({ coin: volSurfaces.coin, surface: volSurfaces.surface }).from(volSurfaces)) {
        const v = listVol(r.surface, now);
        if (v) out[r.coin] = v;
      }
      return out;
    });
  }
  if (!filling) {
    filling = fill(priority(markets)).finally(() => {
      filling = null;
    });
  }
  const out: Record<string, ListVol> = {};
  for (const [k, v] of list) if (v.vol) out[k] = v.vol;
  return out;
}
