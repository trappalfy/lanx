import type { MarketSpec } from '@lanx/core';

export interface BtMarket {
  spec: MarketSpec;
  /** Binance USD-M symbol with the same underlying: Hyperliquid keeps only 5000 candles. */
  proxy: string;
  /** All-in Hyperliquid taker fee. XYZ growth-mode markets pay 0.0045 to 0.009%. */
  takerFee: number;
  /** One-way slippage assumption. */
  slippage: number;
  /** Deribit DVOL currency, where an implied series exists. */
  dvol?: string;
}

const crypto = (coin: string, szDecimals: number, maxLeverage: number): MarketSpec => ({ coin, dex: '', szDecimals, maxLeverage, cls: 'crypto', category: '' });
const xyz = (coin: string, szDecimals: number, maxLeverage: number, cls: MarketSpec['cls']): MarketSpec => ({ coin: `xyz:${coin}`, dex: 'xyz', szDecimals, maxLeverage, cls, category: cls });

export const BT_MARKETS: Record<string, BtMarket> = {
  BTC: { spec: crypto('BTC', 5, 40), proxy: 'BTCUSDT', takerFee: 0.00045, slippage: 0.0001, dvol: 'BTC' },
  ETH: { spec: crypto('ETH', 4, 25), proxy: 'ETHUSDT', takerFee: 0.00045, slippage: 0.0001, dvol: 'ETH' },
  SOL: { spec: crypto('SOL', 2, 20), proxy: 'SOLUSDT', takerFee: 0.00045, slippage: 0.0002 },
  HYPE: { spec: crypto('HYPE', 2, 10), proxy: 'HYPEUSDT', takerFee: 0.00045, slippage: 0.0002 },
  NVDA: { spec: xyz('NVDA', 3, 10, 'stocks'), proxy: 'NVDAUSDT', takerFee: 0.00009, slippage: 0.0003 },
  TSLA: { spec: xyz('TSLA', 3, 20, 'stocks'), proxy: 'TSLAUSDT', takerFee: 0.00009, slippage: 0.0003 },
  SP500: { spec: xyz('SP500', 3, 50, 'indices'), proxy: 'SPYUSDT', takerFee: 0.00009, slippage: 0.0002 },
  GOLD: { spec: xyz('GOLD', 4, 25, 'commodities'), proxy: 'XAUUSDT', takerFee: 0.0009, slippage: 0.0002 },
  CL: { spec: xyz('CL', 3, 20, 'commodities'), proxy: 'CLUSDT', takerFee: 0.00009, slippage: 0.0003 },
};

export const FROM = Date.UTC(2026, 7, 1);
export const TEST_FROM = Date.UTC(2026, 8, 1);
export const TO = Date.UTC(2026, 11, 1);
export const DATA_DIR = new URL('../../../../.data/backtest/', import.meta.url).pathname;
