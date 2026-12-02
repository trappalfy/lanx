'use client';

import { useMemo } from 'react';
import { DAY_MS, expiryChoices, quote, roundPx, sigmaFor, yearsBetween, type CoreConfig, type ExpiryChoice, type Kind, type Quote, type SigmaResult, type VolSurface } from '@lanx/core';
import type { Market } from '@lanx/feeds';
import { useLiveCtx, useMarkets, useNow, useSurface } from '@/lib/client/live';
import { useTicket } from '@/lib/client/ticket';

export interface TicketModel {
  market: Market | undefined;
  S: number | null;
  prevDay: number | null;
  funding: number | null;
  cfg: CoreConfig | null;
  surface: VolSurface | null;
  volError: boolean;
  now: number | null;
  choices: ExpiryChoice[];
  expiry: ExpiryChoice | null;
  K: number | null;
  sig: SigmaResult | null;
  quote: Quote | null;
}

export function quoteAt(
  a: { market: Market; S: number; cfg: CoreConfig; surface: VolSurface; now: number; kind: Kind; budget: number },
  m: number,
  expiryTs: number,
): { K: number; sig: SigmaResult; quote: Quote } | null {
  const K = roundPx(a.S * m, a.market.szDecimals);
  const sig = sigmaFor(a.surface, a.now, K / a.S, expiryTs, a.cfg);
  if (!sig) return null;
  return { K, sig, quote: quote({ kind: a.kind, S: a.S, K, T: yearsBetween(a.now, expiryTs), sigma: sig.sigma, budget: a.budget, market: a.market }, a.cfg) };
}

/** Everything the chart, the grid and the ticket show, computed once. */
export function useTicketModel(): TicketModel {
  const { coin, kind, budget, m, expiryId } = useTicket();
  const markets = useMarkets();
  const market = markets.data?.find((x) => x.coin === coin);
  const live = useLiveCtx(market?.coin);
  const vol = useSurface(market?.coin);
  const now = useNow(10_000);
  const S = live?.mark ?? market?.mark ?? null;
  const cfg = vol.data?.cfg ?? null;
  const surface = vol.data?.surface ?? null;

  const choices = useMemo(() => (now !== null && cfg ? expiryChoices(now, cfg.tenorsDays, now + (cfg.agentValidDays - cfg.agentCloseDays) * DAY_MS) : []), [now, cfg]);
  const expiry = choices.find((c) => c.id === expiryId) ?? choices[0] ?? null;

  const r = useMemo(
    () => (market && S !== null && cfg && surface && now !== null && expiry ? quoteAt({ market, S, cfg, surface, now, kind, budget }, m, expiry.ts) : null),
    [market, S, cfg, surface, now, expiry, kind, budget, m],
  );

  return {
    market, S, cfg, surface, now, choices, expiry,
    prevDay: live?.prevDay ?? market?.prevDay ?? null,
    funding: live?.funding ?? market?.funding ?? null,
    volError: vol.isError,
    K: r?.K ?? null,
    sig: r?.sig ?? null,
    quote: r?.quote ?? null,
  };
}
