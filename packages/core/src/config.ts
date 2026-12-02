import type { Kind, MarketClass, MarketSpec } from './types';

export interface CoreConfig {
  volCushion: number;
  /** Lower bound for the base volatility. */
  minBaseVol: number;
  floorClose: number;
  shrinkLevels: number[];
  /** Share of the option size the hedge may be off before it is traded. Both swings twice as far. */
  rebalanceBand: { single: number; both: number };
  minBudgetUsd: number;
  maxBudgetUsd: number;
  maxTotalOpenBudgetUsd: number;
  /** Positions the engine manages at the same time; more are refused politely. */
  maxOpenPositions: number;
  minOrderUsd: number;
  /** Markets that trade less than this in a day are not offered. */
  minVolume24h: number;
  /** Cap on notional / budget. On XYZ the two higher caps apply only to what Hyperliquid itself files there. */
  sizeCap: { major: number; crypto: number; xyz: number; xyzIndices: number; xyzCommodities: number };
  majors: string[];
  strikeLo: number;
  strikeHi: number;
  tenorsDays: number[];
  agentValidDays: number;
  /** Positions are closed this many days before the trading key expires. */
  agentCloseDays: number;
  agentWarnDays: number;
  /** Server rejects an intent when the size moved more than this. */
  maxSizeDrift: number;
  intentMaxAgeSec: number;
  iocSlippage: number;
  /** Leverage used for the hedge, capped by the market maximum. */
  hedgeLeverage: number;
  /** Kept free on top of everything else. */
  reserveUsd: number;
  /** Lanx fee per order as a fraction. */
  lanxFee: number;
  /** Hyperliquid base taker fee as a fraction, used for estimates only. */
  hlTakerFee: number;
}

export const DEFAULT_CONFIG: CoreConfig = {
  volCushion: 1.2,
  minBaseVol: 0.15,
  floorClose: 0.97,
  shrinkLevels: [0.7, 0.9],
  rebalanceBand: { single: 0.1, both: 0.15 },
  minBudgetUsd: 20,
  maxBudgetUsd: 1000,
  maxTotalOpenBudgetUsd: 25_000,
  maxOpenPositions: 100,
  minOrderUsd: 10,
  minVolume24h: 2_000_000,
  sizeCap: { major: 60, crypto: 40, xyz: 15, xyzIndices: 60, xyzCommodities: 30 },
  majors: ['BTC', 'ETH'],
  strikeLo: 0.9,
  strikeHi: 1.1,
  tenorsDays: [1, 3, 7, 14, 30],
  agentValidDays: 90,
  agentCloseDays: 3,
  agentWarnDays: 30,
  maxSizeDrift: 0.02,
  intentMaxAgeSec: 60,
  iocSlippage: 0.003,
  hedgeLeverage: 20,
  reserveUsd: 2,
  lanxFee: 0.0005,
  hlTakerFee: 0.00045,
};

type Env = Record<string, string | undefined>;

function num(env: Env, key: string, def: number): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const v = Number(raw);
  if (!Number.isFinite(v)) throw new Error(`${key} is not a number`);
  return v;
}

function list(env: Env, key: string, def: number[]): number[] {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const v = raw.split(',').map((s) => Number(s.trim()));
  if (v.some((x) => !Number.isFinite(x))) throw new Error(`${key} is not a list of numbers`);
  return v;
}

/** Defaults from the brief, overridden by server environment. */
export function configFromEnv(env: Env): CoreConfig {
  const d = DEFAULT_CONFIG;
  return {
    ...d,
    volCushion: num(env, 'VOL_CUSHION', d.volCushion),
    floorClose: num(env, 'FLOOR_CLOSE', d.floorClose),
    shrinkLevels: list(env, 'SHRINK_LEVELS', d.shrinkLevels),
    rebalanceBand: {
      single: num(env, 'REBALANCE_BAND', d.rebalanceBand.single),
      both: num(env, 'REBALANCE_BAND_BOTH', d.rebalanceBand.both),
    },
    minBudgetUsd: num(env, 'MIN_BUDGET_USD', d.minBudgetUsd),
    maxBudgetUsd: num(env, 'MAX_BUDGET_USD', d.maxBudgetUsd),
    maxTotalOpenBudgetUsd: num(env, 'MAX_TOTAL_OPEN_BUDGET_USD', d.maxTotalOpenBudgetUsd),
    maxOpenPositions: num(env, 'MAX_OPEN_POSITIONS', d.maxOpenPositions),
    minVolume24h: num(env, 'MIN_VOLUME_24H', d.minVolume24h),
    sizeCap: {
      major: num(env, 'SIZE_CAP_MAJOR', d.sizeCap.major),
      crypto: num(env, 'SIZE_CAP_CRYPTO', d.sizeCap.crypto),
      xyz: num(env, 'SIZE_CAP_XYZ', d.sizeCap.xyz),
      xyzIndices: num(env, 'SIZE_CAP_XYZ_INDICES', d.sizeCap.xyzIndices),
      xyzCommodities: num(env, 'SIZE_CAP_XYZ_COMMODITIES', d.sizeCap.xyzCommodities),
    },
    lanxFee: num(env, 'LANX_BUILDER_FEE_F', d.lanxFee * 1e5) / 1e5,
  };
}

export function sizeCapFor(cfg: CoreConfig, m: Pick<MarketSpec, 'coin' | 'dex' | 'category'>): number {
  if (m.dex === '') return cfg.majors.includes(m.coin) ? cfg.sizeCap.major : cfg.sizeCap.crypto;
  if (m.category === 'indices') return cfg.sizeCap.xyzIndices;
  if (m.category === 'commodities') return cfg.sizeCap.xyzCommodities;
  return cfg.sizeCap.xyz;
}

export function bandFor(cfg: CoreConfig, kind: Kind): number {
  return kind === 'both' ? cfg.rebalanceBand.both : cfg.rebalanceBand.single;
}

/** Hyperliquid `perpCategories` values mapped onto the four tabs. */
export function classFromCategory(dex: string, category: string | undefined): MarketClass {
  if (dex === '') return 'crypto';
  switch (category) {
    case 'stocks':
    case 'stock':
    case 'preipo':
      return 'stocks';
    case 'commodities':
      return 'commodities';
    case 'crypto':
      return 'crypto';
    default:
      return 'indices';
  }
}
