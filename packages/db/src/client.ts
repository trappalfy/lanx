import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema>;

export interface Connection {
  db: Db;
  sql: postgres.Sql;
}

/** `pooled`: through a transaction pooler, which cannot keep prepared statements. The engine needs a direct connection for its leader lock. */
export function connect(url: string, max = 8, pooled = false): Connection {
  const sql = postgres(url, { max, onnotice: () => {}, ...(pooled ? { prepare: false, idle_timeout: 20 } : {}) });
  return { db: drizzle(sql, { schema }), sql };
}
