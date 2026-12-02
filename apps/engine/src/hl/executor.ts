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
}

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
  /** Tops the isolated margin up to `target`. Returns the margin now held. */
  ensureMargin(p: PositionRow, market: Market, target: number): Promise<number>;
  /** Null when there is nothing to compare with (paper). `fresh` skips every cache. */
  actual(p: PositionRow, market: Market, fresh?: boolean): Promise<Actual | null>;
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
