import { and, eq, intents } from '@lanx/db';
import { getDb } from '@/lib/server/db';
import { fail, json, sessionAddress } from '@/lib/server/session';
import type { IntentView } from '@/lib/types';

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  const { id } = await ctx.params;
  const db = getDb();
  if (!db || !/^[0-9a-f-]{36}$/.test(id)) return fail(404, 'Not found.');
  const [row] = await db.select().from(intents).where(and(eq(intents.id, id), eq(intents.userAddress, address)));
  if (!row) return fail(404, 'Not found.');
  const out: IntentView = { id: row.id, status: row.status, error: row.error, positionId: row.positionId };
  return json(out);
}
