import { migrate as run } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath } from 'node:url';
import { connect, type Db } from './client';

export async function migrate(db: Db): Promise<void> {
  await run(db, { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
}

// `pnpm migrate`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  const { db, sql } = connect(url, 1);
  await migrate(db);
  await sql.end();
  console.log('migrated');
}
