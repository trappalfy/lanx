import 'server-only';
import { actions, and, batches, count, desc, engineState, eq, isNotNull, ne, positions, sql } from '@lanx/db';
import type { EngineStatusView, LedgerSummary } from '@/lib/types';
import { cached } from './cache';
import { getDb } from './db';

interface Heartbeat {
  at: number;
  mode: 'paper' | 'live';
  pauseOpens: boolean;
  open: number;
}

const STALE_MS = 45_000;

async function readStatus(): Promise<EngineStatusView> {
  const off: EngineStatusView = { state: 'offline', mode: 'paper', heartbeatAt: null, openPositions: 0 };
  const db = getDb();
  if (!db) return off;
  const [row] = await db.select().from(engineState).where(eq(engineState.key, 'heartbeat'));
  if (!row) return off;
  const h = row.value as Heartbeat;
  const fresh = Date.now() - h.at < STALE_MS;
  return {
    state: !fresh ? 'offline' : h.pauseOpens ? 'paused' : h.mode,
    mode: h.mode,
    heartbeatAt: new Date(h.at).toISOString(),
    openPositions: h.open,
  };
}

const status = (key: string, ttlMs: number) =>
  cached(key, ttlMs, () => readStatus().catch(() => ({ state: 'offline' as const, mode: 'paper' as const, heartbeatAt: null, openPositions: 0 })));

export const getEngineStatus = (): Promise<EngineStatusView> => status('status', 3000);

/** For the monitor, which asks rarely: an old answer must not hide an engine that just stopped. */
export const getEngineHealth = (): Promise<EngineStatusView> => status('health', 250);

const contract = () => process.env.LEDGER_CONTRACT || null;
const chainId = () => Number(process.env.ELYSIUM_CHAIN_ID) || 99901;

async function readLedger(limit: number): Promise<LedgerSummary> {
  const empty: LedgerSummary = { batches: [], totals: { opened: 0, volumeUsd: 0, openBudgetUsd: 0, actions: 0 }, contract: contract(), chainId: chainId() };
  const db = getDb();
  if (!db) return empty;
  const [rows, opened, open, vol] = await Promise.all([
    db
      .select({ id: batches.id, fromAction: batches.fromAction, toAction: batches.toAction, actions: batches.count, root: batches.root, createdAt: batches.createdAt, txHash: batches.txHash, anchoredAt: batches.anchoredAt, paper: batches.paper })
      .from(batches)
      .orderBy(desc(batches.id))
      .limit(limit),
    db.select({ n: count() }).from(positions).where(and(isNotNull(positions.openedAt), eq(positions.paper, false))),
    db.select({ s: sql<number>`coalesce(sum(${positions.budgetUsd}), 0)::float8` }).from(positions).where(and(ne(positions.status, 'closed'), eq(positions.paper, false))),
    db
      .select({ s: sql<number>`coalesce(sum(abs(${actions.fillSz}) * ${actions.fillPx}), 0)::float8`, n: count() })
      .from(actions)
      .innerJoin(positions, eq(actions.positionId, positions.id))
      .where(eq(positions.paper, false)),
  ]);
  return {
    ...empty,
    batches: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), anchoredAt: r.anchoredAt?.toISOString() ?? null })),
    totals: { opened: opened[0]?.n ?? 0, openBudgetUsd: open[0]?.s ?? 0, volumeUsd: vol[0]?.s ?? 0, actions: vol[0]?.n ?? 0 },
  };
}

export function getLedger(limit: number): Promise<LedgerSummary> {
  return cached(`ledger:${limit}`, 10_000, () => readLedger(limit));
}

export async function getBatchJson(id: number): Promise<string | null> {
  const db = getDb();
  if (!db) return null;
  const [row] = await db.select({ json: batches.json }).from(batches).where(eq(batches.id, id));
  return row?.json ?? null;
}
