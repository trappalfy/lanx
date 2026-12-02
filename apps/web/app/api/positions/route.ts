import { and, desc, eq, positions } from '@lanx/db';
import { getDb } from '@/lib/server/db';
import { getEngineStatus } from '@/lib/server/engine';
import { fail, json, sessionAddress } from '@/lib/server/session';
import type { PositionView } from '@/lib/types';

export async function GET() {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  const db = getDb();
  if (!db) return json({ positions: [] });
  const paper = (await getEngineStatus()).mode === 'paper';
  const rows = await db.select().from(positions).where(and(eq(positions.userAddress, address), eq(positions.paper, paper))).orderBy(desc(positions.createdAt)).limit(200);
  const out: PositionView[] = rows.map((r) => ({
    id: r.id, coin: r.coin, dex: r.dex, kind: r.kind, strike: r.strike, expiry: r.expiry.toISOString(), budgetUsd: r.budgetUsd,
    q: r.q, qInitial: r.qInitial, sigmaUsed: r.sigmaUsed, volSource: r.volSource, shrinks: r.shrinks, status: r.status,
    closeReason: r.closeReason, lossUsd: r.lossUsd, pnlUsd: r.pnlUsd, feesUsd: r.feesUsd, fundingUsd: r.fundingUsd,
    openedAt: r.openedAt?.toISOString() ?? null, closedAt: r.closedAt?.toISOString() ?? null, paper: r.paper,
  }));
  return json({ positions: out });
}
