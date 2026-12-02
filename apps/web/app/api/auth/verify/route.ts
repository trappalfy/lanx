import { parseSiweMessage } from 'viem/siwe';
import { recoverMessageAddress } from 'viem';
import { users } from '@lanx/db';
import { getDb } from '@/lib/server/db';
import { fail, getSession, json } from '@/lib/server/session';

export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return fail(503, 'Sign in is not configured.');
  const b = (await req.json().catch(() => null)) as { message?: string; signature?: `0x${string}` } | null;
  if (!b?.message || !b.signature || b.message.length > 2000) return fail(400, 'Bad request.');

  const m = parseSiweMessage(b.message);
  // Not x-forwarded-host: whoever calls can set it, and then a message signed for another site would pass.
  const host = req.headers.get('host');
  const nonce = s.nonce;
  s.nonce = undefined;
  const ok =
    m.address !== undefined &&
    m.domain === host &&
    nonce !== undefined &&
    m.nonce === nonce &&
    m.version === '1' &&
    (!m.expirationTime || m.expirationTime.getTime() > Date.now()) &&
    (await recoverMessageAddress({ message: b.message, signature: b.signature }).catch(() => null))?.toLowerCase() === m.address.toLowerCase();
  if (!ok || !m.address) {
    await s.save();
    return fail(401, 'Signature does not match.');
  }
  const address = m.address.toLowerCase();
  s.address = address;
  await s.save();
  const db = getDb();
  if (db) await db.insert(users).values({ address }).onConflictDoUpdate({ target: users.address, set: { lastSeenAt: new Date() } });
  return json({ address });
}
