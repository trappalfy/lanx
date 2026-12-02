import { json, sessionAddress } from '@/lib/server/session';

export async function GET() {
  return json({ address: await sessionAddress() });
}
