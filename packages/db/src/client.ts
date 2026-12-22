import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema';

/** Matches docker-compose.yml. Production must set DATABASE_URL. */
const LOCAL_DATABASE_URL = 'postgres://twiggy:twiggy@localhost:5432/twiggy';

export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.NODE_ENV === 'production') throw new Error('DATABASE_URL is required in production');
  return LOCAL_DATABASE_URL;
}

export function connect(url: string = databaseUrl(), options: PoolConfig = {}) {
  const pool = new Pool({ ...options, connectionString: url });
  // Hosted Postgres closes idle connections when it sleeps. Unhandled, that would crash the process.
  pool.on('error', (error) => console.error('Idle database connection closed:', error.message));
  return { db: drizzle(pool, { schema }), pool, close: () => pool.end() };
}

export type Database = ReturnType<typeof connect>['db'];

export async function runMigrations(db: Database): Promise<void> {
  const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
  await migrate(db, { migrationsFolder });
}
