import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { ALL_TABLES } from './backup-sqlite.mjs';

export const IMPORT_TABLES = [
  'users',
  'profiles',
  'language_profiles',
  'user_preferences',
  'agent_runs',
  'run_steps',
  'tool_history',
  'communication_sessions',
  'communication_turns',
  'activities',
  'attempts',
  'conversations',
  'messages',
  'vocabulary',
  'reviews',
  'learning_plans',
  'learner_insights',
  'agent_memories',
  'notifications',
];

const TABLE_COLUMNS = {
  users: ['id', 'email', 'name', 'password_hash', 'password_salt', 'created_at'],
  profiles: ['user_id', 'language', 'native_language', 'level', 'goal', 'daily_minutes', 'updated_at'],
  language_profiles: ['user_id', 'language', 'native_language', 'level', 'goal', 'daily_minutes', 'preferences', 'updated_at'],
  user_preferences: ['user_id', 'preferences', 'updated_at'],
  agent_runs: ['id', 'user_id', 'language', 'workflow', 'status', 'started_at', 'finished_at', 'error_code'],
  run_steps: ['id', 'run_id', 'agent', 'status', 'started_at', 'finished_at', 'output', 'error_code'],
  tool_history: ['id', 'user_id', 'language', 'tool', 'input', 'result', 'run_id', 'created_at', 'favourite'],
  communication_sessions: ['id', 'user_id', 'language_a', 'language_b', 'created_at'],
  communication_turns: ['id', 'session_id', 'user_id', 'speaker', 'source_language', 'target_language', 'transcript', 'translation', 'explanation', 'created_at'],
  activities: ['id', 'user_id', 'language', 'kind', 'content', 'created_at', 'completed_at'],
  attempts: ['id', 'user_id', 'language', 'kind', 'activity_id', 'input', 'result', 'score', 'duration_seconds', 'created_at'],
  conversations: ['id', 'user_id', 'title', 'revision', 'created_at', 'updated_at'],
  messages: ['id', 'user_id', 'language', 'role', 'content', 'created_at', 'conversation_id', 'position', 'metadata', 'updated_at', 'tutor_sections'],
  vocabulary: ['id', 'user_id', 'language', 'term', 'normalized_term', 'translation', 'example', 'tags', 'ease', 'repetitions', 'interval_days', 'due_at', 'created_at'],
  reviews: ['id', 'word_id', 'user_id', 'rating', 'scheduled_days', 'created_at'],
  learning_plans: ['id', 'user_id', 'language', 'plan', 'created_at'],
  learner_insights: ['user_id', 'language', 'insights', 'updated_at'],
  agent_memories: ['user_id', 'language', 'agent', 'memory', 'updated_at'],
  notifications: ['id', 'user_id', 'activity_id', 'title', 'created_at', 'read_at'],
};

const JSONB_COLUMNS = new Set([
  'preferences',
  'output',
  'input',
  'result',
  'content',
  'metadata',
  'tutor_sections',
  'tags',
  'plan',
  'insights',
  'memory',
]);

const BOOLEAN_COLUMNS = new Set(['favourite']);

function normalizeJson(value, table, column) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const parsed = JSON.parse(value);
    return JSON.stringify(parsed);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  throw new Error(`Unexpected value for JSONB column ${table}.${column}`);
}

export function convertRowForPostgres(table, row) {
  const columns = TABLE_COLUMNS[table];
  if (!columns) throw new Error(`Unsupported table "${table}"`);
  return columns.map(column => {
    const value = row[column];
    if (BOOLEAN_COLUMNS.has(column)) return Boolean(value);
    if (JSONB_COLUMNS.has(column)) return normalizeJson(value, table, column);
    return value ?? null;
  });
}

function buildInsertStatement(table) {
  const columns = TABLE_COLUMNS[table];
  const placeholders = columns.map((column, index) => {
    const param = `$${index + 1}`;
    return JSONB_COLUMNS.has(column) ? `${param}::jsonb` : param;
  });
  return `INSERT INTO public.${table} (${columns.join(', ')}) VALUES (${placeholders.join(', ')})`;
}

export function loadSqliteSnapshot(sourcePath) {
  const resolved = resolve(sourcePath || './data/tutor.sqlite');
  if (!existsSync(resolved)) {
    throw new Error(`Source SQLite database not found: ${resolved}`);
  }
  const db = new DatabaseSync(resolved, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').all();
    if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
      throw new Error(`SQLite source failed integrity check: ${JSON.stringify(integrity)}`);
    }
    const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
    if (fkViolations.length > 0) {
      throw new Error(`SQLite source has ${fkViolations.length} foreign-key violation(s).`);
    }
    const rows = {};
    const counts = {};
    for (const table of ALL_TABLES) {
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!exists) throw new Error(`Missing table "${table}" in source SQLite database.`);
      counts[table] = db.prepare(`SELECT count(*) AS count FROM "${table}"`).get().count;
    }
    for (const table of IMPORT_TABLES) {
      const columns = TABLE_COLUMNS[table].join(', ');
      rows[table] = db.prepare(`SELECT ${columns} FROM "${table}"`).all();
    }
    return { sourcePath: resolved, counts, rows };
  } finally {
    db.close();
  }
}

export function createStrictPostgresPool({ url, ca }) {
  if (!url) throw new Error('SUPABASE_DB_URL is required to run the PostgreSQL migration.');
  const connection = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(connection.protocol)) {
    throw new Error('SUPABASE_DB_URL must be a postgres:// or postgresql:// connection string.');
  }
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) connection.searchParams.delete(key);
  return new pg.Pool({
    connectionString: connection.href,
    ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 4,
    connectionTimeoutMillis: 10000,
    statement_timeout: 60000,
  });
}

export async function migrateSqliteToPostgres({ sourcePath, url, ca, dryRun = false, verifyOnly = false }) {
  const snapshot = loadSqliteSnapshot(sourcePath);
  const pool = createStrictPostgresPool({ url, ca });
  const client = await pool.connect();
  try {
    const existingTables = new Set((await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
    )).rows.map(row => row.table_name));
    for (const table of ALL_TABLES) {
      if (!existingTables.has(table)) {
        throw new Error(`Target PostgreSQL database is missing required table "public.${table}". Run Supabase migrations first.`);
      }
    }

    const pgCountsBefore = {};
    for (const table of ALL_TABLES) {
      pgCountsBefore[table] = Number((await client.query(`SELECT count(*)::int AS count FROM public.${table}`)).rows[0].count);
    }

    if (verifyOnly) {
      const mismatches = [];
      for (const table of IMPORT_TABLES) {
        if (pgCountsBefore[table] !== snapshot.counts[table]) {
          mismatches.push({ table, sqlite: snapshot.counts[table], postgres: pgCountsBefore[table] });
        }
      }
      return { ok: mismatches.length === 0, mode: 'verify-only', sqliteCounts: snapshot.counts, postgresCounts: pgCountsBefore, mismatches };
    }

    // Refuse blind overwrites if target already has rows in any imported table.
    const populatedTargetTables = IMPORT_TABLES.filter(table => pgCountsBefore[table] > 0 && snapshot.counts[table] > 0);
    if (populatedTargetTables.length > 0) {
      throw new Error(
        `Import conflict detected: target PostgreSQL already contains rows in ${populatedTargetTables.map(t => `${t}(${pgCountsBefore[t]})`).join(', ')}. Stopping to avoid overwriting existing Supabase data.`
      );
    }

    await client.query('BEGIN');
    await client.query("SET LOCAL search_path TO pg_catalog, public");
    try {
      const inserted = {};
      for (const table of IMPORT_TABLES) {
        const sql = buildInsertStatement(table);
        let count = 0;
        for (const rawRow of snapshot.rows[table]) {
          const values = convertRowForPostgres(table, rawRow);
          await client.query(sql, values);
          count++;
        }
        inserted[table] = count;
      }

      const pgCountsAfter = {};
      for (const table of ALL_TABLES) {
        pgCountsAfter[table] = Number((await client.query(`SELECT count(*)::int AS count FROM public.${table}`)).rows[0].count);
      }

      for (const table of IMPORT_TABLES) {
        if (pgCountsAfter[table] !== snapshot.counts[table]) {
          throw new Error(`Post-import count mismatch in "${table}": expected ${snapshot.counts[table]}, found ${pgCountsAfter[table]}`);
        }
      }
      if (pgCountsAfter.sessions !== pgCountsBefore.sessions) {
        throw new Error('Unexpected change to sessions table; sessions must not be imported.');
      }

      if (dryRun) {
        await client.query('ROLLBACK');
        return { ok: true, mode: 'dry-run', rolledBack: true, skippedTables: ['sessions'], sqliteCounts: snapshot.counts, verifiedCounts: pgCountsAfter };
      }

      await client.query('COMMIT');
      return { ok: true, mode: 'commit', skippedTables: ['sessions'], inserted, sqliteCounts: snapshot.counts, postgresCounts: pgCountsAfter };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

function parseCliArgs(argv) {
  const args = { dryRun: false, verifyOnly: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source' && argv[i + 1]) args.sourcePath = argv[++i];
    else if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--verify-only') args.verifyOnly = true;
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseCliArgs(process.argv.slice(2));
  const result = await migrateSqliteToPostgres({
    sourcePath: args.sourcePath || process.env.DATABASE_PATH || './data/tutor.sqlite',
    url: process.env.SUPABASE_DB_URL,
    ca: process.env.SUPABASE_DB_CA_FILE ? readFileSync(process.env.SUPABASE_DB_CA_FILE, 'utf8') : undefined,
    dryRun: args.dryRun,
    verifyOnly: args.verifyOnly,
  });
  console.log(JSON.stringify(result, null, 2));
}
