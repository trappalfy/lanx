import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { ipKey, RateLimit } from '@lanx/core';

const COOKIE = 'gate';
const DAYS_30 = 60 * 60 * 24 * 30;
// The site's own CSP names what it talks to, so the closed answers carry another one.
const BARE = { 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'", 'X-Robots-Tag': 'noindex' };

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

function typed(req: NextRequest): string {
  const [kind, raw] = (req.headers.get('authorization') ?? '').split(' ');
  if (kind !== 'Basic' || !raw) return '';
  const s = Buffer.from(raw, 'base64').toString();
  return s.slice(s.indexOf(':') + 1);
}

/** Per caller and minute. A whole mobile network can stand behind one address, so reading is generous. */
const reads = new RateLimit(1200);
const writes = new RateLimit(120);

function tooMany(req: NextRequest): boolean {
  const path = req.nextUrl.pathname;
  if (path === '/api/status' || (!path.startsWith('/api/') && path !== '/enter')) return false;
  const ip = req.headers.get('x-real-ip');
  if (!ip) return false;
  const write = req.method !== 'GET' || path === '/api/auth/nonce' || path === '/enter';
  return !(write ? writes : reads).ok(ipKey(ip));
}

/** While SITE_PASSWORD is set, the site exists only for whoever entered it at /enter. No matcher: files are closed too. */
export function proxy(req: NextRequest) {
  if (tooMany(req)) return NextResponse.json({ error: 'Too many requests. Try again in a minute.' }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } });
  const password = process.env.SITE_PASSWORD;
  if (!password) return NextResponse.next();
  const pass = createHmac('sha256', password).update(COOKIE).digest('hex');
  if (same(req.cookies.get(COOKIE)?.value ?? '', pass)) return NextResponse.next();

  const path = req.nextUrl.pathname;
  // The host's health check carries no cookie.
  if (path === '/api/status') return new NextResponse('ok', { headers: BARE });
  if (path !== '/enter') return new NextResponse('Not found', { status: 404, headers: BARE });
  if (!same(typed(req), password)) return new NextResponse('', { status: 401, headers: { ...BARE, 'WWW-Authenticate': 'Basic realm="Private"' } });
  const res = NextResponse.redirect(new URL('/app', req.url), { status: 303, headers: BARE });
  res.cookies.set(COOKIE, pass, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: DAYS_30 });
  return res;
}
