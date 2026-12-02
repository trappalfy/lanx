import { NextResponse } from 'next/server';
import { getMarkets } from '@/lib/server/data';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const markets = await getMarkets();
    return NextResponse.json({ ts: Date.now(), markets }, { headers: { 'Cache-Control': 'public, s-maxage=3, stale-while-revalidate=15' } });
  } catch {
    return NextResponse.json({ error: 'Hyperliquid is not answering right now.' }, { status: 502 });
  }
}
