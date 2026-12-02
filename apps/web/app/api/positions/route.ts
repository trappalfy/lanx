import { desc, eq, positions } from '@lanx/db';
import { getDb } from '@/lib/server/db';
import { fail, json, sessionAddress } from '@/lib/server/session';
import type { PositionView } from '@/lib/types';

export async function GET() {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  const db = getDb();
  if (!db) return json({ positions: [] });
  const rows = await db.select().from(positions).where(eq(positions.userAddress, address)).orderBy(desc(positions.createdAt)).limit(200);
  const out: PositionView[] = rows.map((r) => ({
    id: r.id, coin: r.coin, dex: r.dex, kind: r.kind, strike: r.strike, expiry: r.expiry.toISOString(), budgetUsd: r.budgetUsd,
    q: r.q, qInitial: r.qInitial, sigmaUsed: r.sigmaUsed, volSource: r.volSource, shrinks: r.shrinks, status: r.status,
    closeReason: r.closeReason, lossUsd: r.lossUsd, pnlUsd: r.pnlUsd, feesUsd: r.feesUsd, fundingUsd: r.fundingUsd,
    openedAt: r.openedAt?.toISOString() ?? null, closedAt: r.closedAt?.toISOString() ?? null, paper: r.paper,
  }));
  return json({ positions: out });
}
