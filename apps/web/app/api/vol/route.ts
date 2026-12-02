import { NextResponse, type NextRequest } from 'next/server';
import { getMarket, serverConfig } from '@/lib/server/data';
import { getSurface } from '@/lib/server/surfaces';

export const dynamic = 'force-dynamic';

/** Volatility surface for one market. The client prices with the same core as the engine. */
export async function GET(req: NextRequest) {
  const coin = req.nextUrl.searchParams.get('coin') ?? '';
  try {
    const m = await getMarket(coin);
    if (!m) return NextResponse.json({ error: 'Unknown market.' }, { status: 404 });
    const surface = await getSurface(coin);
    return NextResponse.json({ surface, cfg: serverConfig }, { headers: { 'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=60' } });
  } catch {
    return NextResponse.json({ error: 'Volatility is not available right now.' }, { status: 502 });
  }
}
