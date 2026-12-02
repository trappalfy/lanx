'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CoreConfig, VolSurface } from '@lanx/core';
import type { Market } from '@lanx/feeds';
import type { ListVol } from '@/lib/server/surfaces';
import { subscribe } from './hlws';

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`);
  return (await r.json()) as T;
}

export function useMarkets(refetchMs = 10_000) {
  return useQuery({
    queryKey: ['markets'],
    queryFn: () => getJson<{ markets: Market[] }>('/api/markets').then((d) => d.markets),
    refetchInterval: refetchMs,
    staleTime: refetchMs / 2,
  });
}

export function useSurface(coin: string | undefined) {
  return useQuery({
    queryKey: ['vol', coin],
    queryFn: () => getJson<{ surface: VolSurface; cfg: CoreConfig }>(`/api/vol?coin=${encodeURIComponent(coin as string)}`),
    enabled: !!coin,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export function useListVols() {
  return useQuery({
    queryKey: ['vols'],
    queryFn: () => getJson<{ vols: Record<string, ListVol> }>('/api/vols').then((d) => d.vols),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
}

export interface LiveCtx {
  mark: number;
  oracle: number;
  funding: number;
  prevDay: number;
}

/** Mark price of one market, straight from Hyperliquid. */
export function useLiveCtx(coin: string | undefined): LiveCtx | null {
  const [ctx, setCtx] = useState<{ coin: string; v: LiveCtx } | null>(null);
  useEffect(() => {
    if (!coin) return;
    return subscribe({ type: 'activeAssetCtx', coin }, (d) => {
      const c = (d as { ctx?: { markPx: string; oraclePx: string; funding: string; prevDayPx: string } }).ctx;
      if (!c) return;
      setCtx({ coin, v: { mark: +c.markPx, oracle: +c.oraclePx, funding: +c.funding, prevDay: +c.prevDayPx } });
    });
  }, [coin]);
  return ctx && ctx.coin === coin ? ctx.v : null;
}

/** Mid prices of every market on a dex, sampled once a second. */
export function useMids(dexes: readonly string[]): Record<string, number> {
  const [mids, setMids] = useState<Record<string, number>>({});
  const key = dexes.join(',');
  useEffect(() => {
    const buf: Record<string, number> = {};
    let dirty = false;
    const offs = key.split(',').map((dex) =>
      subscribe(dex ? { type: 'allMids', dex } : { type: 'allMids' }, (d) => {
        const m = (d as { mids?: Record<string, string> }).mids;
        if (!m) return;
        for (const k in m) buf[k] = Number(m[k]);
        dirty = true;
      }),
    );
    const t = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      setMids({ ...buf });
    }, 1000);
    return () => {
      clearInterval(t);
      for (const off of offs) off();
    };
  }, [key]);
  return mids;
}

/** A clock that ticks; returns null on the server so markup stays stable. */
export function useNow(ms = 1000): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useMedia(query: string): boolean {
  const [v, set] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    set(m.matches);
    const on = () => set(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return v;
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)');
