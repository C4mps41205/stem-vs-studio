import { Client } from "pg";

/**
 * Shared harness for integration tests against a disposable PostgreSQL
 * database. `TEST_DATABASE_URL` must point to a maintenance connection (for
 * example postgresql://svs:change_me_dev@localhost:5432/postgres). Each suite
 * creates its own `svs_it_*` database and drops it afterwards; the development
 * database is never used.
 */

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

export function hasTestDatabase(): boolean {
  return Boolean(TEST_DATABASE_URL);
}

export type DisposableDatabase = {
  dbName: string;
  databaseUrl: string;
  drop: () => Promise<void>;
};

export async function createDisposableDatabase(): Promise<DisposableDatabase> {
  const adminUrl = TEST_DATABASE_URL;
  if (!adminUrl) throw new Error("TEST_DATABASE_URL is required");
  const dbName = `svs_it_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"`);
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  process.env.DATABASE_URL = url.toString();

  return {
    dbName,
    databaseUrl: url.toString(),
    drop: async () => {
      // No FORCE: terminating lingering sockets surfaces as unhandled client
      // errors. Retry briefly while connections finish closing instead.
      try {
        for (let attempt = 0; attempt < 10; attempt += 1) {
          try {
            await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
            break;
          } catch (caught) {
            if (attempt === 9) throw caught;
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
        }
      } finally {
        await admin.end();
      }
    },
  };
}

export async function applyMigrations(): Promise<void> {
  const { runMigrations } = await import("../db/migrate.js");
  await runMigrations();
}
