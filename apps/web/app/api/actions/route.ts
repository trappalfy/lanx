import { actions, asc, eq } from '@lanx/db';
import { getDb } from '@/lib/server/db';
import { fail, json } from '@/lib/server/session';
import type { ActionView } from '@/lib/types';

/** Actions of one position. Everything here is in the public batches anyway. */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('position') ?? '';
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail(400, 'Bad request.');
  const db = getDb();
  if (!db) return json({ actions: [] });
  const rows = await db.select().from(actions).where(eq(actions.positionId, id)).orderBy(asc(actions.id)).limit(1000);
  const out: ActionView[] = rows.map((a) => ({
    id: a.id, type: a.type, ts: a.ts.toISOString(), markPx: a.markPx, heldBefore: a.heldBefore, heldAfter: a.heldAfter,
    fillPx: a.fillPx, feeUsd: a.feeUsd + a.builderFeeUsd, batchId: a.batchId,
  }));
  return json({ actions: out });
}
