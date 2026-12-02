import { configFromEnv, networkOf, parseAllowlist, type Allowlist, type CoreConfig, type HlNetwork } from '@lanx/core';

export type Mode = 'paper' | 'live';

export interface Env {
  mode: Mode;
  databaseUrl: string;
  tickMs: number;
  /** Set by env; the admin command can also pause. */
  pauseOpens: boolean;
  /** Closes everything and refuses new positions. Only on the owner's direct order. */
  closeAll: boolean;
  hlApi: string;
  hlWs: string;
  network: HlNetwork;
  /** Closed test: only these accounts may open in live mode. Null is everyone. */
  allow: Allowlist;
  deriveApi: string;
  /** Required in live mode. */
  encKey: Buffer | null;
  encKeyVersion: number;
  /** Older master keys, kept only until every row is sealed with the current one. */
  oldEncKeys: Map<number, Buffer>;
  /** Needed in live mode when there is a fee. */
  builder: `0x${string}` | null;
  /** Tenths of a basis point. 0 is no fee: orders go out without the code and nobody approves anything. */
  builderFeeF: number;
  alertWebhook: string | null;
  /** Request weight per minute the engine allows itself. Hyperliquid's limit is 1200 per IP, and the IP may be shared. */
  hlWeight: number;
  ledgerContract: `0x${string}` | null;
  ledgerSignerKey: `0x${string}` | null;
  ledgerIntervalMin: number;
  elysiumRpc: string | null;
  elysiumChainId: number;
  cfg: CoreConfig;
}

const hex = (s: string | undefined, bytes: number): `0x${string}` | null => {
  if (!s) return null;
  const v = (s.startsWith('0x') ? s : `0x${s}`).toLowerCase();
  if (!new RegExp(`^0x[0-9a-f]{${bytes * 2}}$`).test(v)) throw new Error('a hex setting is malformed');
  return v as `0x${string}`;
};

function oldKeys(raw: string | undefined): Map<number, Buffer> {
  const out = new Map<number, Buffer>();
  for (const part of (raw ?? '').split(',').filter(Boolean)) {
    const [v, k] = part.split(':');
    out.set(Number(v), Buffer.from(k ?? '', 'base64'));
  }
  return out;
}

/** Hyperliquid takes whole numbers up to 100 (0.1%) on perps. */
function feeF(raw: string | undefined): number {
  if (!raw?.trim()) return 50;
  const v = Number(raw);
  if (!Number.isInteger(v) || v < 0 || v > 100) throw new Error('LANX_BUILDER_FEE_F must be a whole number from 0 to 100');
  return v;
}

export function loadEnv(e: NodeJS.ProcessEnv = process.env): Env {
  const mode = (e.ENGINE_MODE || 'paper') as Mode;
  if (mode !== 'paper' && mode !== 'live') throw new Error('ENGINE_MODE must be paper or live');
  if (!e.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const encKey = e.AGENT_KEY_ENC_KEY ? Buffer.from(e.AGENT_KEY_ENC_KEY, 'base64') : null;
  if (encKey && encKey.length !== 32) throw new Error('AGENT_KEY_ENC_KEY must be 32 bytes in base64');
  if (mode === 'live' && !encKey) throw new Error('AGENT_KEY_ENC_KEY is required in live mode');
  const builder = hex(e.LANX_BUILDER_ADDRESS, 20);
  const builderFeeF = feeF(e.LANX_BUILDER_FEE_F);
  if (mode === 'live' && builderFeeF > 0 && !builder) throw new Error('LANX_BUILDER_ADDRESS is required in live mode');
  const hlApi = e.HL_API_URL || 'https://api.hyperliquid.xyz';
  const hlWs = e.HL_WS_URL || 'wss://api.hyperliquid.xyz/ws';
  const network = networkOf(hlApi);
  if (networkOf(hlWs) !== network) throw new Error('HL_API_URL and HL_WS_URL are on different networks');
  return {
    mode,
    databaseUrl: e.DATABASE_URL,
    tickMs: Number(e.ENGINE_TICK_MS) || 3000,
    pauseOpens: e.ENGINE_PAUSE_OPENS === 'true',
    closeAll: e.ENGINE_CLOSE_ALL === 'true',
    hlApi,
    hlWs,
    network,
    allow: parseAllowlist(e.ALLOWED_ADDRESSES),
    deriveApi: e.DERIVE_API_URL || 'https://api.derive.xyz/v3',
    encKey,
    encKeyVersion: Number(e.AGENT_KEY_VERSION) || 1,
    oldEncKeys: oldKeys(e.AGENT_KEY_ENC_KEYS_OLD),
    builder,
    builderFeeF,
    alertWebhook: e.ALERT_WEBHOOK_URL || null,
    hlWeight: Math.min(1200, Math.max(300, Number(e.HL_WEIGHT_PER_MIN) || 1000)),
    ledgerContract: hex(e.LEDGER_CONTRACT, 20),
    ledgerSignerKey: hex(e.LEDGER_SIGNER_KEY, 32),
    ledgerIntervalMin: Number(e.LEDGER_INTERVAL_MIN) || 10,
    elysiumRpc: e.ELYSIUM_RPC_URL || null,
    elysiumChainId: Number(e.ELYSIUM_CHAIN_ID) || 99901,
    cfg: configFromEnv(e),
  };
}
