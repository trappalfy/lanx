import type { PositionRow } from '@lanx/db';
import type { Market } from '@lanx/feeds';

export interface OrderReq {
  p: PositionRow;
  market: Market;
  /** Signed size in coins. */
  sz: number;
  mark: number;
  reduceOnly: boolean;
  cloid: `0x${string}`;
  /** Tolerance from mark for the IOC limit. */
  slippage: number;
}

export interface Fill {
  /** Signed filled size; 0 when nothing traded. */
  sz: number;
  px: number;
  fee: number;
  builderFee: number;
  /** The fees are an estimate; `ledger` has the exact ones a moment later. */
  estimated?: boolean;
  /** No answer: the order may have filled, or may still fill. */
  unsure?: boolean;
}

/** The totals of a position from Hyperliquid's own list of fills. */
export interface Settled {
  held: number;
  cash: number;
  fees: number;
  funding: number;
  foreign: boolean;
  /** One order; null while Hyperliquid does not list it. */
  of(cloid: string): Fill | null;
}

/** `cached` may be seconds old, `state` reads the size and margin now, `all` the fills too. */
export type Depth = 'cached' | 'state' | 'all';

/** What Hyperliquid says about one position, for reconciliation. */
export interface Actual {
  size: number;
  /** Equity of the isolated position. */
  margin: number;
  /** A liquidation was seen on this coin since the position opened. */
  liquidated: boolean;
  /** Our stop order filled. */
  stopFilled: boolean;
  /** Fills on this coin that did not come from this engine and were not accepted yet. */
  foreign: boolean;
  /** Everything recomputed from Hyperliquid fills since the position opened. */
  ledger: { held: number; cash: number; fees: number };
  funding: number;
}

export interface Executor {
  readonly paper: boolean;
  /** Before the first order: leverage and margin mode. Throws with a user-readable reason. */
  prepare(p: PositionRow, market: Market, needUsd: number): Promise<void>;
  order(r: OrderReq): Promise<Fill>;
  /** Replaces the stop behind the position. `null` removes it. Returns the new cloid. */
  setStop(p: PositionRow, market: Market, px: number | null): Promise<string | null>;
  /** Tops the isolated margin up to `target`. `added` is what it took; with `known` the margin is not read first. */
  ensureMargin(p: PositionRow, market: Market, target: number, known?: number): Promise<{ margin: number; added: number }>;
  /** Null when there is nothing to compare with (paper). */
  actual(p: PositionRow, market: Market, depth?: Depth): Promise<Actual | null>;
  /** Exact fees and totals, read without hurry. Null in paper. */
  ledger(p: PositionRow, withFunding?: boolean): Promise<Settled | null>;
  /** Takes every stop of a finished position off the exchange. */
  sweep(p: PositionRow, market: Market): Promise<void>;
  /** Nothing more will be asked about this position. */
  forget(positionId: string): void;
  /** What an order with this cloid did, for orders whose answer was lost. */
  lookup(p: PositionRow, cloid: string): Promise<Fill>;
}

/** The byte after the position: what the order was for. */
const ORDER = '0d';
const STOP = '57';

function cloid(positionId: string, tag: string): `0x${string}` {
  const b = crypto.getRandomValues(new Uint8Array(7));
  return `0x${cloidPrefix(positionId)}${tag}${Buffer.from(b).toString('hex')}`;
}

/** The first half names the position, so every fill can be told apart from a trade made by hand. */
export const newCloid = (positionId: string) => cloid(positionId, ORDER);

/** A stop is recognised by its cloid alone, so one whose answer was lost is still ours. */
export const newStopCloid = (positionId: string) => cloid(positionId, STOP);

export const cloidPrefix = (positionId: string): string => positionId.replaceAll('-', '').slice(0, 16);

export const isOurs = (positionId: string, cloid: string | undefined): boolean => cloid?.toLowerCase().startsWith(`0x${cloidPrefix(positionId)}`) ?? false;

export const isStop = (positionId: string, cloid: string | undefined): boolean => cloid?.toLowerCase().startsWith(`0x${cloidPrefix(positionId)}${STOP}`) ?? false;

/** All-in taker fee estimate: XYZ growth-mode markets are ten times cheaper. */
export function takerFee(m: Market): number {
  if (m.dex === '') return 0.00045;
  return m.growthMode ? 0.00009 : 0.0009;
}

/** The same moment for everybody would be a spike of requests. */
export const spread = (id: string, ms: number) => (Number.parseInt(id.slice(0, 8), 16) / 0x1_0000_0000) * ms;
