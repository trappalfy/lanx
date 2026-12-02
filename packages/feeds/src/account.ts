import { hlInfo, type FetchOpts } from './hl';

/** How a Hyperliquid account holds its collateral. `standard` covers "disabled" and "default". */
export type AccountMode = 'standard' | 'unified' | 'dexAbstraction';

interface PerpState {
  withdrawable: string;
  marginSummary: { accountValue: string };
  assetPositions: {
    position: {
      coin: string;
      szi: string;
      entryPx: string | null;
      leverage: { type: 'isolated' | 'cross'; value: number; rawUsd?: string };
      marginUsed: string;
      liquidationPx: string | null;
      unrealizedPnl: string;
    };
  }[];
}

export interface HlPosition {
  coin: string;
  size: number;
  entryPx: number;
  marginUsed: number;
  isolated: boolean;
  leverage: number;
  liquidationPx: number | null;
}

export interface HlAccount {
  mode: AccountMode;
  /** USDC that can back a new position on this dex. */
  freeUsdc: number;
  /** In standard mode: USDC on the main dex that has to move before it can back an XYZ position. */
  movableUsdc: number;
  positions: HlPosition[];
}

export async function loadAccountMode(user: string, o: FetchOpts = {}): Promise<AccountMode> {
  const m = await hlInfo<string>({ type: 'userAbstraction', user }, o);
  if (m === 'unifiedAccount' || m === 'portfolioMargin') return 'unified';
  return m === 'dexAbstraction' ? 'dexAbstraction' : 'standard';
}

async function perpState(user: string, dex: string, o: FetchOpts): Promise<PerpState> {
  return hlInfo<PerpState>(dex ? { type: 'clearinghouseState', user, dex } : { type: 'clearinghouseState', user }, o);
}

function positionsIn(s: PerpState): HlPosition[] {
  return s.assetPositions
    .map(({ position: p }) => ({
      coin: p.coin,
      size: Number(p.szi),
      entryPx: Number(p.entryPx ?? 0),
      marginUsed: Number(p.marginUsed),
      isolated: p.leverage.type === 'isolated',
      leverage: p.leverage.value,
      liquidationPx: p.liquidationPx === null ? null : Number(p.liquidationPx),
    }))
    .filter((p) => p.size !== 0);
}

export async function loadHlPositions(user: string, dex: string, o: FetchOpts = {}): Promise<HlPosition[]> {
  return positionsIn(await perpState(user, dex, o));
}

/** Free USDC for a market on `dex`, with the positions already held there. `known` skips the question about the account mode. */
export async function loadAccount(user: string, dex: string, o: FetchOpts = {}, known?: AccountMode): Promise<HlAccount> {
  const [mode, main, own] = await Promise.all([
    known ?? loadAccountMode(user, o),
    perpState(user, '', o),
    dex ? perpState(user, dex, o) : Promise.resolve(null),
  ]);
  const positions = positionsIn(own ?? main);
  if (mode === 'unified') {
    const spot = await hlInfo<{ balances: { coin: string; total: string; hold: string }[] }>({ type: 'spotClearinghouseState', user }, o);
    const usdc = spot.balances.find((b) => b.coin === 'USDC');
    return { mode, freeUsdc: usdc ? Math.max(0, Number(usdc.total) - Number(usdc.hold)) : 0, movableUsdc: 0, positions };
  }
  const free = Number(main.withdrawable);
  if (dex === '' || mode === 'dexAbstraction') return { mode, freeUsdc: free, movableUsdc: 0, positions };
  return { mode, freeUsdc: Number(own?.withdrawable ?? 0), movableUsdc: free, positions };
}

/** Max builder fee the user approved, as a fraction. */
export async function loadBuilderApproval(user: string, builder: string, o: FetchOpts = {}): Promise<number> {
  // Tenths of a basis point: 50 is 0.05%.
  return (await hlInfo<number>({ type: 'maxBuilderFee', user, builder }, o)) / 1e5;
}

export interface HlAgent {
  address: string;
  name: string;
  validUntil: number | null;
}

export async function loadAgents(user: string, o: FetchOpts = {}): Promise<HlAgent[]> {
  const a = await hlInfo<{ address: string; name: string; validUntil?: number }[]>({ type: 'extraAgents', user }, o);
  return a.map((x) => ({ address: x.address.toLowerCase(), name: x.name, validUntil: x.validUntil ?? null }));
}
