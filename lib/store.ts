// Game storage: one JSON row per game in Postgres (Neon), or memory for local play.
import { neon } from '@neondatabase/serverless';
import type { Game } from './game.ts';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const sql = url ? neon(url) : null;

type Row = { state: Game; version: number };
const memory = ((globalThis as any).__games ??= new Map<string, Row>()) as Map<string, Row>;

let ready: Promise<unknown> | null = null;
function ensureTable() {
  if (!sql) return Promise.resolve();
  ready ??= sql`CREATE TABLE IF NOT EXISTS games (
    code text PRIMARY KEY,
    state jsonb NOT NULL,
    version integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`;
  return ready;
}

export async function load(code: string): Promise<Row | null> {
  if (!sql) {
    const row = memory.get(code);
    return row ? structuredClone(row) : null;
  }
  await ensureTable();
  const rows = (await sql`SELECT state, version FROM games WHERE code = ${code}`) as Row[];
  return rows[0] ?? null;
}

export async function insert(game: Game): Promise<boolean> {
  if (!sql) {
    if (memory.has(game.code)) return false;
    memory.set(game.code, { state: structuredClone(game), version: 0 });
    return true;
  }
  await ensureTable();
  const rows = await sql`INSERT INTO games (code, state) VALUES (${game.code}, ${JSON.stringify(game)}::jsonb)
    ON CONFLICT (code) DO NOTHING RETURNING code`;
  return rows.length > 0;
}

// Save only if nobody else saved since we loaded. Returns false on conflict.
export async function save(game: Game, version: number): Promise<boolean> {
  if (!sql) {
    const row = memory.get(game.code);
    if (!row || row.version !== version) return false;
    memory.set(game.code, { state: structuredClone(game), version: version + 1 });
    return true;
  }
  const rows = await sql`UPDATE games SET state = ${JSON.stringify(game)}::jsonb, version = version + 1, updated_at = now()
    WHERE code = ${game.code} AND version = ${version} RETURNING code`;
  return rows.length > 0;
}

// Load, change, save; retry if two phones pressed buttons at the same moment.
export async function update<T>(code: string, fn: (g: Game) => T): Promise<{ game: Game; version: number; result: T }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await load(code);
    if (!row) throw new NotFound();
    const result = fn(row.state);
    if (await save(row.state, row.version)) return { game: row.state, version: row.version + 1, result };
    await new Promise((r) => setTimeout(r, 30 + Math.random() * 120));
  }
  throw new Error('The game is busy. Try again.');
}

export class NotFound extends Error {}
