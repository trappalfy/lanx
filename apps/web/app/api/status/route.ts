import { getEngineStatus } from '@/lib/server/engine';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json(await getEngineStatus(), { headers: { 'Cache-Control': 'public, max-age=5, s-maxage=5' } });
}
