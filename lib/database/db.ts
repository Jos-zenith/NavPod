import 'server-only';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Minimal SQL access layer with two drivers:
 *  - postgres.js against DATABASE_URL (Supabase Postgres in deployed environments)
 *  - PGlite (embedded Postgres, WASM) for local development and tests
 * Both run the same SQL from supabase/migrations.
 */

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  readonly kind: 'postgres' | 'pglite';
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

type GlobalWithDb = typeof globalThis & { __pocDb?: Promise<Db> };
const g = globalThis as GlobalWithDb;

export function getDb(): Promise<Db> {
  if (!g.__pocDb) {
    g.__pocDb = createDb().catch((err) => {
      g.__pocDb = undefined;
      throw err;
    });
  }
  return g.__pocDb;
}

/** Test helper: drop the cached connection so the next getDb() starts fresh. */
export async function resetDbForTests(): Promise<void> {
  const current = g.__pocDb;
  g.__pocDb = undefined;
  if (current) await (await current).close().catch(() => undefined);
}

async function createDb(): Promise<Db> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return createPostgresDb(url);
  if (process.env.VERCEL) {
    throw new Error('DATABASE_URL is required when deployed. The embedded PGlite database is for local use only.');
  }
  const db = await createPgliteDb(process.env.PGLITE_DATA_DIR?.trim() || '.data/pglite');
  // Local embedded database: apply migrations + seed automatically.
  await migrate(db);
  return db;
}

async function createPostgresDb(url: string): Promise<Db> {
  const { default: postgres } = await import('postgres');
  // prepare:false is required for Supabase's transaction-mode connection pooler.
  const sql = postgres(url, { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 10 });
  type Unsafe = { unsafe: (text: string, params?: never[]) => PromiseLike<unknown> };
  const wrap = (s: Unsafe): Queryable => ({
    async query<T>(text: string, params: unknown[] = []) {
      const rows = await s.unsafe(text, params as never[]);
      return rows as unknown as T[];
    },
  });
  const root = wrap(sql as unknown as Unsafe);
  return {
    kind: 'postgres',
    query: root.query,
    tx: async (fn) => (await sql.begin((t) => fn(wrap(t as unknown as Unsafe)))) as never,
    close: () => sql.end({ timeout: 5 }),
  };
}

async function createPgliteDb(dataDir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const memory = dataDir.startsWith('memory://');
  if (!memory) await mkdir(path.resolve(dataDir), { recursive: true });
  const pg = memory ? new PGlite() : new PGlite(path.resolve(dataDir));
  await pg.waitReady;
  type PgQ = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
  const wrap = (q: PgQ): Queryable => ({
    async query<T>(text: string, params: unknown[] = []) {
      const res = await q.query(text, params);
      return res.rows as T[];
    },
  });
  const root = wrap(pg as unknown as PgQ);
  return {
    kind: 'pglite',
    query: root.query,
    tx: (fn) => pg.transaction((t) => fn(wrap(t as unknown as PgQ))),
    close: () => pg.close(),
  };
}

/** Applies supabase/migrations/*.sql in order (tracked in schema_migrations), then supabase/seed.sql. */
export async function migrate(db: Db): Promise<void> {
  const root = process.cwd();
  const dir = path.join(root, 'supabase', 'migrations');
  await db.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  const applied = new Set((await db.query<{ name: string }>('select name from schema_migrations')).map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    await db.tx(async (q) => {
      for (const statement of splitSql(sql)) await q.query(statement);
      await q.query('insert into schema_migrations (name) values ($1)', [file]);
    });
  }
  const seed = await readFile(path.join(root, 'supabase', 'seed.sql'), 'utf8');
  for (const statement of splitSql(seed)) await db.query(statement);
}

/** Splits a migration file into statements. Supports plain DDL/DML (no dollar-quoted bodies). */
export function splitSql(sql: string): string[] {
  return sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}
