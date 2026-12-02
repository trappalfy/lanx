import { fail, getSession, json } from '@/lib/server/session';

export async function POST() {
  const s = await getSession();
  if (!s) return fail(503, 'Sign in is not configured.');
  s.destroy();
  return json({});
}
