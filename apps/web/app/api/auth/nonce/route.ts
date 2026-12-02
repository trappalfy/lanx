import { generateSiweNonce } from 'viem/siwe';
import { fail, getSession, json } from '@/lib/server/session';

export async function GET() {
  const s = await getSession();
  if (!s) return fail(503, 'Sign in is not configured.');
  s.nonce = generateSiweNonce();
  await s.save();
  return json({ nonce: s.nonce });
}
