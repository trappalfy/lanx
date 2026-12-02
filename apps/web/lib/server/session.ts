import 'server-only';
import { randomBytes } from 'node:crypto';
import { getIronSession, type IronSession } from 'iron-session';
import { cookies } from 'next/headers';

export interface SessionData {
  nonce?: string;
  address?: string;
}

const g = globalThis as unknown as { __lanxSecret?: string };

function secret(): string | null {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production') return null;
  g.__lanxSecret ??= randomBytes(32).toString('hex');
  return g.__lanxSecret;
}

export async function getSession(): Promise<IronSession<SessionData> | null> {
  const password = secret();
  if (!password) return null;
  return getIronSession<SessionData>(await cookies(), {
    password,
    cookieName: 'lanx_session',
    ttl: 60 * 60 * 24 * 7,
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' },
  });
}

export async function sessionAddress(): Promise<string | null> {
  return (await getSession())?.address ?? null;
}

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

const MAX_BODY = 16_000;

/** The body of a request, or null. Reads no more than it needs, whatever is sent. */
export async function readJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > MAX_BODY) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return null;
  }
}

export const fail = (status: number, error: string) => json({ error }, status);
