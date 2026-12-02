import type { Kind } from './types';

export type IntentAction = 'open' | 'close' | 'resync';

/** Numbers travel as decimal strings so the wallet shows exactly what is signed. */
export interface LanxIntent {
  action: IntentAction;
  coin: string;
  dex: string;
  kind: Kind;
  strike: string;
  /** Unix seconds. */
  expiry: number;
  budget: string;
  /** Size in the ticket as a multiple of the budget. */
  maxSizeX: string;
  /** Decimal string, unique per account. */
  nonce: string;
  /** Unix seconds. */
  deadline: number;
}

export const INTENT_TYPES = {
  LanxIntent: [
    { name: 'action', type: 'string' },
    { name: 'coin', type: 'string' },
    { name: 'dex', type: 'string' },
    { name: 'kind', type: 'string' },
    { name: 'strike', type: 'string' },
    { name: 'expiry', type: 'uint64' },
    { name: 'budget', type: 'string' },
    { name: 'maxSizeX', type: 'string' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const;

/** The wallet signs with its own chain id; nothing here is ever sent on chain. */
export function intentTypedData(i: LanxIntent, chainId: number) {
  return {
    domain: { name: 'Lanx', version: '1', chainId },
    types: INTENT_TYPES,
    primaryType: 'LanxIntent' as const,
    message: {
      action: i.action,
      coin: i.coin,
      dex: i.dex,
      kind: i.kind,
      strike: i.strike,
      expiry: BigInt(i.expiry),
      budget: i.budget,
      maxSizeX: i.maxSizeX,
      nonce: BigInt(i.nonce),
      deadline: BigInt(i.deadline),
    },
  };
}

const DEC = /^\d{1,12}(\.\d{1,8})?$/;

/** Shape check. Returns an error string or null. */
export function checkIntent(i: LanxIntent, nowSec: number, maxAgeSec: number): string | null {
  if (!['open', 'close', 'resync'].includes(i.action)) return 'bad action';
  if (!['up', 'down', 'both'].includes(i.kind)) return 'bad kind';
  if (!/^([a-z0-9]{1,10}:)?[A-Za-z0-9]{1,20}$/.test(i.coin)) return 'bad coin';
  if (i.dex !== (i.coin.includes(':') ? i.coin.split(':')[0] : '')) return 'bad dex';
  if (!DEC.test(i.strike) || !DEC.test(i.budget) || !DEC.test(i.maxSizeX)) return 'bad number';
  if (!/^\d{1,39}$/.test(i.nonce)) return 'bad nonce';
  if (!Number.isInteger(i.expiry) || !Number.isInteger(i.deadline)) return 'bad time';
  if (i.deadline < nowSec) return 'expired';
  if (i.deadline > nowSec + maxAgeSec) return 'deadline too far';
  return null;
}
