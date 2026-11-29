import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALL_TABLES = [
  'users',
  'sessions',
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

function countRows(db, tables = ALL_TABLES) {
  const counts = {};
  for (const table of tables) {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    if (!exists) throw new Error(`Required table "${table}" is missing from SQLite database.`);
    counts[table] = db.prepare(`SELECT count(*) AS count FROM "${table}"`).get().count;
  }
  return counts;
}

function verifySqliteDatabase(db, label) {
  const integrity = db.prepare('PRAGMA integrity_check').all();
  if (integrity.length !== 1 || integrity[0].integrity_check !== 'ok') {
    throw new Error(`${label} failed PRAGMA integrity_check: ${JSON.stringify(integrity)}`);
  }
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  if (fkViolations.length > 0) {
    throw new Error(`${label} failed PRAGMA foreign_key_check (${fkViolations.length} violations).`);
  }
}

export async function backupSqlite({ sourcePath, destPath }) {
  const resolvedSource = resolve(sourcePath || './data/tutor.sqlite');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const resolvedDest = resolve(destPath || `./data/backups/tutor-backup-${stamp}.sqlite`);

  if (!existsSync(resolvedSource)) {
    throw new Error(`Source SQLite database not found: ${resolvedSource}`);
  }
  if (existsSync(resolvedDest)) {
    throw new Error(`Backup destination already exists and will not be overwritten: ${resolvedDest}`);
  }

  mkdirSync(dirname(resolvedDest), { recursive: true });

  const sourceDb = new DatabaseSync(resolvedSource);
  let sourceCounts;
  let totalPages;
  try {
    sourceDb.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    verifySqliteDatabase(sourceDb, 'Source SQLite database');
    sourceCounts = countRows(sourceDb);
    // Use SQLite's online backup API (copies committed WAL + main DB atomically without modifying source data).
    totalPages = await backup(sourceDb, resolvedDest);
  } finally {
    sourceDb.close();
  }

  const backupDb = new DatabaseSync(resolvedDest, { readOnly: true });
  let backupCounts;
  try {
    verifySqliteDatabase(backupDb, 'SQLite backup');
    backupCounts = countRows(backupDb);
  } finally {
    backupDb.close();
  }

  for (const table of ALL_TABLES) {
    if (sourceCounts[table] !== backupCounts[table]) {
      throw new Error(`Row count mismatch in backup for "${table}": source=${sourceCounts[table]}, backup=${backupCounts[table]}`);
    }
  }

  return {
    sourcePath: resolvedSource,
    destPath: resolvedDest,
    sizeBytes: statSync(resolvedDest).size,
    totalPages,
    counts: backupCounts,
    totalRecords: Object.values(backupCounts).reduce((sum, count) => sum + count, 0),
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source' && argv[i + 1]) args.sourcePath = argv[++i];
    else if (argv[i] === '--dest' && argv[i + 1]) args.destPath = argv[++i];
  }
  return args;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseCliArgs(process.argv.slice(2));
  const result = await backupSqlite({
    sourcePath: args.sourcePath || process.env.DATABASE_PATH || './data/tutor.sqlite',
    destPath: args.destPath,
  });
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
}
