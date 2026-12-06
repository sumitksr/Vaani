import { neon } from "@neondatabase/serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzleNeon } from "drizzle-orm/neon-http";
import path from "node:path";
import * as schema from "./schema";

export type Schema = typeof schema;
/** The query surface shared by the Neon (production) and PGlite (local, tests) drivers. */
export type DB = PgDatabase<PgQueryResultHKT, Schema>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

/**
 * In-memory or on-disk embedded Postgres, migrated and ready. Used locally and in tests.
 * Loaded lazily so deployments (which use Neon) never load PGlite's WebAssembly.
 */
export async function createPgliteDb(dataDir?: string): Promise<DB> {
  const [{ PGlite }, { drizzle }, { migrate }] = await Promise.all([
    import("@electric-sql/pglite"),
    import("drizzle-orm/pglite"),
    import("drizzle-orm/pglite/migrator"),
  ]);
  const db = drizzle(new PGlite(dataDir), { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as DB;
}

function createNeonDb(url: string): DB {
  return drizzleNeon(neon(url), { schema }) as unknown as DB;
}

// One client per server process. Next.js dev reloads modules, so keep it on globalThis.
const g = globalThis as unknown as { __vaaniDb?: Promise<DB> };

export function getDb(): Promise<DB> {
  if (!g.__vaaniDb) {
    const url = process.env.DATABASE_URL;
    if (!url && process.env.VERCEL) {
      return Promise.reject(new Error("DATABASE_URL is not set on this deployment."));
    }
    g.__vaaniDb = url ? Promise.resolve(createNeonDb(url)) : createPgliteDb(path.join(process.cwd(), ".pglite"));
  }
  return g.__vaaniDb;
}

/** Tests swap in their own database. */
export function setDbForTests(db: DB) {
  g.__vaaniDb = Promise.resolve(db);
}
