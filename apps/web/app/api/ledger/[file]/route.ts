import { getBatchJson } from '@/lib/server/engine';
import { fail } from '@/lib/server/session';

/** `/api/ledger/12.json`: the exact bytes whose keccak-256 is the batch root. */
export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const m = /^(\d{1,9})\.json$/.exec((await ctx.params).file);
  if (!m) return fail(404, 'Not found.');
  const body = await getBatchJson(Number(m[1]));
  if (body === null) return fail(404, 'Not found.');
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="lanx-batch-${m[1]}.json"`,
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
