import { getLedger } from '@/lib/server/engine';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const limit = Math.min(100, Math.max(1, Number(new URL(req.url).searchParams.get('limit')) || 20));
  return Response.json(await getLedger(limit), { headers: { 'Cache-Control': 'public, max-age=10, s-maxage=10' } });
}
