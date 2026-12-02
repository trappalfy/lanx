import { getEngineHealth } from '@/lib/server/engine';

export const dynamic = 'force-dynamic';

/** For an outside monitor: 503 while the engine does not report. */
export async function GET() {
  const s = await getEngineHealth();
  return Response.json({ engine: s.state }, { status: s.state === 'offline' ? 503 : 200, headers: { 'Cache-Control': 'no-store' } });
}
