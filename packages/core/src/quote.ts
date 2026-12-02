import { bandFor, sizeCapFor, type CoreConfig } from './config';
import { lotSize } from './hl';
import type { BsInput } from './math';
import { breakevens, hedgeTarget, optionSize, unitPrice } from './product';
import type { Kind, MarketSpec } from './types';

export type QuoteErrorCode =
  | 'bad_input'
  | 'strike_range'
  | 'budget_min'
  | 'budget_max'
  | 'budget_small'
  | 'size_cap';

export interface QuoteError {
  code: QuoteErrorCode;
  message: string;
}

export interface QuoteInput extends BsInput {
  kind: Kind;
  budget: number;
  market: MarketSpec;
}

export interface Quote {
  kind: Kind;
  unitPrice: number;
  /** Option size in coins. */
  q: number;
  /** q * S in USD. */
  notional: number;
  /** notional / budget. */
  sizeX: number;
  sizeCap: number;
  /** Signed hedge at open, in coins. */
  hedge: number;
  breakevens: number[];
  maxLoss: number;
  /** Smallest budget this market and strike can be rebalanced with. */
  minBudget: number;
  /** Estimated Lanx fee on the opening order. */
  openFee: number;
  /** Free USDC the account needs before opening. */
  needs: number;
  leverage: number;
  error: QuoteError | null;
}

export const ERR = {
  overLimit: 'This size is over the limit. Pick a closer strike or a later expiry.',
  tooSmall: (min: number) => `Budget too small for this market. Try $${min} or more.`,
  belowMin: (min: number) => `The minimum budget is $${min}.`,
  aboveMax: (max: number) => `The maximum budget is $${max} per position for now.`,
  strike: 'Pick a strike between 90% and 110% of the price.',
  bad: 'Check the strike, the expiry and the budget.',
  notEnough: (x: string) =>
    `Not enough free USDC on Hyperliquid. Add $${x} or lower the budget.`,
  alreadyHeld: (coin: string) =>
    `You already hold ${coin} on this account. Close it first or use another wallet.`,
  closedTest: 'Lanx is in a closed test. This wallet is not on the list yet.',
  moved: 'Price moved. Review the new size.',
  full: 'Lanx is full right now. Try again later.',
  attention: (coin: string) =>
    `Your position on ${coin} changed outside Lanx. Close it or resync.`,
  keyExpires: (d: number) => `Your trading key expires in ${d} days. Renew`,
} as const;

/** Budget buttons in the ticket: up to four round amounts inside the limits. */
export function budgetPresets(cfg: Pick<CoreConfig, 'minBudgetUsd' | 'maxBudgetUsd'>): number[] {
  const fit = [5, 10, 20, 50, 100, 250, 500].filter((b) => b >= cfg.minBudgetUsd && b <= cfg.maxBudgetUsd);
  return fit.length > 0 ? fit.slice(0, 4) : [cfg.minBudgetUsd];
}

/** Smallest budget for which one rebalance step is both tradable and at least one lot. */
export function minTradableBudget(
  price: number,
  S: number,
  szDecimals: number,
  band: number,
  cfg: CoreConfig,
): number {
  const byNotional = (cfg.minOrderUsd / band) * (price / S);
  const byLot = (lotSize(szDecimals) / band) * price;
  return Math.max(cfg.minBudgetUsd, Math.ceil(Math.max(byNotional, byLot)));
}

/**
 * Free USDC needed before opening: the budget, initial margin for the largest hedge,
 * fees for opening and closing it, and a small reserve.
 */
export function requiredUsdc(
  budget: number,
  maxHedgeNotional: number,
  leverage: number,
  cfg: CoreConfig,
): number {
  const fees = maxHedgeNotional * (cfg.lanxFee + cfg.hlTakerFee) * 2;
  return budget + maxHedgeNotional / leverage + fees + cfg.reserveUsd;
}

export function quote(input: QuoteInput, cfg: CoreConfig): Quote {
  const { kind, budget, market, S, K } = input;
  const price = unitPrice(kind, input);
  const q = optionSize(budget, price);
  const notional = q * S;
  const sizeX = notional / budget;
  const cap = sizeCapFor(cfg, market);
  const hedge = hedgeTarget(kind, q, input);
  const minBudget = minTradableBudget(price, S, market.szDecimals, bandFor(cfg, kind), cfg);
  const leverage = Math.max(1, Math.min(cfg.hedgeLeverage, market.maxLeverage));

  let error: QuoteError | null = null;
  const bad =
    !(S > 0) || !(K > 0) || !(input.T > 0) || !(input.sigma > 0) || !(budget > 0) || !(price > 0);
  const m = K / S;
  // Ticks can push a 90% strike a hair outside the range.
  const tol = 0.0015;
  if (bad) error = { code: 'bad_input', message: ERR.bad };
  else if (m < cfg.strikeLo - tol || m > cfg.strikeHi + tol)
    error = { code: 'strike_range', message: ERR.strike };
  else if (budget < cfg.minBudgetUsd)
    error = { code: 'budget_min', message: ERR.belowMin(cfg.minBudgetUsd) };
  else if (budget > cfg.maxBudgetUsd)
    error = { code: 'budget_max', message: ERR.aboveMax(cfg.maxBudgetUsd) };
  else if (sizeX > cap) error = { code: 'size_cap', message: ERR.overLimit };
  else if (budget < minBudget)
    error = { code: 'budget_small', message: ERR.tooSmall(minBudget) };

  return {
    kind,
    unitPrice: price,
    q,
    notional,
    sizeX,
    sizeCap: cap,
    hedge,
    breakevens: breakevens(kind, q, K, budget),
    maxLoss: budget,
    minBudget,
    openFee: Math.abs(hedge) * S * cfg.lanxFee,
    needs: requiredUsdc(budget, notional, leverage, cfg),
    leverage,
    error,
  };
}

/** Has the size moved more than the user agreed to? */
export function sizeDrifted(quotedX: number, nowX: number, maxDrift: number): boolean {
  return !(quotedX > 0) || Math.abs(nowX / quotedX - 1) > maxDrift;
}
