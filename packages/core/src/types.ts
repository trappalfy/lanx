export type Kind = 'up' | 'down' | 'both';
export const KINDS: readonly Kind[] = ['up', 'down', 'both'];

export type VolSource = 'derive' | 'realized';
export type MarketClass = 'crypto' | 'stocks' | 'indices' | 'commodities';

export type PositionStatus = 'opening' | 'open' | 'closing' | 'closed' | 'attention';
export type CloseReason = 'expiry' | 'floor' | 'user' | 'liquidation' | 'agent_expiry' | 'admin';
export type ActionType = 'open' | 'rebalance' | 'shrink' | 'close' | 'backstop' | 'margin';

/** The market facts the core needs. Everything here comes from Hyperliquid `meta`. */
export interface MarketSpec {
  /** Name as Hyperliquid knows it: `BTC`, `xyz:NVDA`. */
  coin: string;
  /** Empty string for validator-operated perps, `xyz` for the XYZ dex. */
  dex: string;
  szDecimals: number;
  maxLeverage: number;
  /** Tab in the app. Not a risk class: currencies and unlisted categories share the indices tab. */
  cls: MarketClass;
  /** Hyperliquid's own category, empty when it has none. */
  category: string;
}
