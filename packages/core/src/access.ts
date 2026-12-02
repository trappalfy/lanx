/** Who may open positions and which Hyperliquid the settings point at. */

/** Addresses of the closed test. `null` lets everyone in. */
export type Allowlist = ReadonlySet<string> | null;

export function parseAllowlist(raw: string | undefined): Allowlist {
  if (!raw?.trim()) return null;
  const list = raw.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (list.length === 0 || list.some((x) => !/^0x[0-9a-f]{40}$/.test(x))) throw new Error('ALLOWED_ADDRESSES must be addresses separated by commas');
  return new Set(list);
}

export const isAllowed = (list: Allowlist, address: string): boolean => list === null || list.has(address.toLowerCase());

export type HlNetwork = 'Mainnet' | 'Testnet';

/** Read from the API address, so signatures and requests cannot point at different networks. */
export const networkOf = (apiUrl: string): HlNetwork => (/(^|\.)hyperliquid-testnet\.xyz$/.test(new URL(apiUrl).hostname) ? 'Testnet' : 'Mainnet');

/** USDC as Hyperliquid names it in transfers. */
export const USDC_TOKEN: Record<HlNetwork, string> = {
  Mainnet: 'USDC:0x6d1e7cde53ba9467b783cb7c530ce054',
  Testnet: 'USDC:0xeb62eee3685fc4c43992febcd9e75443',
};
