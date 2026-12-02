import { ERR, isAllowed } from '@lanx/core';
import { agents, and, desc, eq, inArray, sql } from '@lanx/db';
import { allowlist, serverConfig } from '@/lib/server/data';
import { getDb } from '@/lib/server/db';
import { getEngineStatus } from '@/lib/server/engine';
import { fail, json, sessionAddress } from '@/lib/server/session';
import type { OnboardingView } from '@/lib/types';

export async function GET() {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  const db = getDb();
  if (!db) return fail(503, 'Trading is not available yet.');
  const [row] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.userAddress, address), inArray(agents.status, ['requested', 'pending', 'active', 'expiring'])))
    .orderBy(desc(agents.createdAt))
    .limit(1);
  const out: OnboardingView = {
    agent: row ? { status: row.status, address: row.agentAddress, name: row.name, validUntil: row.validUntil?.toISOString() ?? null } : null,
    builder: process.env.LANX_BUILDER_ADDRESS || null,
    fee: serverConfig.lanxFee,
    paper: (await getEngineStatus()).mode === 'paper',
  };
  return json(out);
}

/** Asks the engine for a trading key. The key itself is made and kept there. */
export async function POST() {
  const address = await sessionAddress();
  if (!address) return fail(401, 'Sign in first.');
  if (!isAllowed(allowlist, address)) return fail(403, ERR.closedTest);
  const db = getDb();
  if (!db) return fail(503, 'Trading is not available yet.');
  // Asked again, the same request counts as new, so the engine watches for the approval.
  await db
    .insert(agents)
    .values({ userAddress: address, status: 'requested' })
    .onConflictDoUpdate({ target: agents.userAddress, targetWhere: sql`status in ('requested','pending')`, set: { createdAt: new Date() } });
  return json({});
}
