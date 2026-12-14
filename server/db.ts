import path from "node:path";
import fs from "node:fs";
import { config } from "./config.js";

type Row = Record<string, any>;
interface Db {
  query<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

const SCHEMA = `
create table if not exists users (
  id text primary key,
  username text not null unique,
  role text not null,
  pass_hash text not null,
  disabled boolean not null default false,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);
create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users(id) on delete cascade,
  expires_at timestamptz not null
);
create table if not exists settings (
  key text primary key,
  value jsonb not null
);
create table if not exists tasks (
  id text primary key,
  name text not null,
  owner_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  size_bytes bigint not null,
  meta jsonb not null,
  instruction text not null,
  files jsonb not null,
  warnings jsonb not null,
  zip bytea not null
);
create index if not exists tasks_owner on tasks(owner_id, created_at desc);
create table if not exists evaluations (
  id text primary key,
  task_id text not null references tasks(id) on delete cascade,
  status text not null,
  phase text not null,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  runner text not null,
  checks jsonb not null,
  report jsonb,
  error text
);
create index if not exists evaluations_task on evaluations(task_id, created_at desc);
create table if not exists runs (
  id text primary key,
  evaluation_id text not null references evaluations(id) on delete cascade,
  ord int not null,
  data jsonb not null
);
create index if not exists runs_eval on runs(evaluation_id, ord);
create table if not exists events (
  run_id text not null references runs(id) on delete cascade,
  seq int not null,
  at timestamptz not null default now(),
  kind text not null,
  text text not null,
  exit_code int,
  primary key (run_id, seq)
);
`;

let db: Db | null = null;

async function open(): Promise<Db> {
  if (config.databaseUrl) {
    const { default: pg } = await import("pg");
    const needsSsl = !/localhost|127\.0\.0\.1|sslmode=disable/.test(config.databaseUrl);
    const pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 10,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
    return { query: async (sql, params) => (await pool.query(sql, params as any[])).rows };
  }
  // No DATABASE_URL: an embedded Postgres kept in ./data, so local runs need no setup.
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = path.join(config.dataDir, "pg");
  fs.mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir);
  return { query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[] };
}

export async function initDb(): Promise<void> {
  db = await open();
  for (const statement of SCHEMA.split(";").map((s) => s.trim()).filter(Boolean)) await db.query(statement);
}

export function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  if (!db) throw new Error("Database is not ready.");
  return db.query<T>(sql, params);
}

export async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

/** jsonb parameter helper: both drivers accept a JSON string cast to jsonb. */
export const j = (value: unknown) => JSON.stringify(value);
export const iso = (d: unknown): string | null => (d ? new Date(d as any).toISOString() : null);
