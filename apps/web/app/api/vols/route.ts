import { NextResponse } from 'next/server';
import { getMarkets } from '@/lib/server/data';
import { getBaseVols } from '@/lib/server/surfaces';

export const dynamic = 'force-dynamic';

/** Pricing volatility per market for lists: 7 day, at the money, cushion included. */
export async function GET() {
  try {
    const vols = await getBaseVols(await getMarkets());
    return NextResponse.json({ vols }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600' } });
  } catch {
    return NextResponse.json({ error: 'Volatility is not available right now.' }, { status: 502 });
  }
}
