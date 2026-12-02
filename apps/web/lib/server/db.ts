import 'server-only';
import { connect, type Db } from '@lanx/db';

const g = globalThis as unknown as { __lanxDb?: Db };

/** Null when no database is configured; the site then works without engine data. */
export function getDb(): Db | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  g.__lanxDb ??= connect(url, 10, true).db;
  return g.__lanxDb;
}
