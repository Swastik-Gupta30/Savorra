import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { connect, databaseUrl, runMigrations, type Database } from './client';

export interface TestDatabase {
  db: Database;
  drop(): Promise<void>;
}

async function admin(statement: string): Promise<void> {
  const client = new Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Creates a private, migrated database, so tests never touch development data. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `twiggy_test_${randomUUID().replaceAll('-', '')}`;
  await admin(`CREATE DATABASE ${name}`);
  const url = new URL(databaseUrl());
  url.pathname = `/${name}`;
  const { db, close } = connect(url.href);
  await runMigrations(db);
  return {
    db,
    async drop() {
      await close();
      await admin(`DROP DATABASE ${name}`);
    },
  };
}
