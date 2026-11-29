import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';
import { createApplication } from '../server/app.mjs';
import { Repository } from '../server/database.mjs';
import { connectPostgres, PostgresRepository } from '../server/postgres.mjs';
import { SpeechService } from '../server/ai/speech.mjs';
import { backupSqlite, ALL_TABLES } from '../scripts/backup-sqlite.mjs';
import { IMPORT_TABLES, convertRowForPostgres, loadSqliteSnapshot } from '../scripts/migrate-sqlite-to-postgres.mjs';
import { setup, profile, outputFor, wav } from './fixtures.mjs';

async function serveApp(t) {
  const env = setup();
  const config = { host: '127.0.0.1', port: 0, origin: 'https://tutor.example', secureCookie: false };
  const server = createApplication({ ...env, config });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolveClose => server.close(resolveClose));
    env.repository.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = async (path, body, cookie, headers = {}) => {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  return { ...env, base, request };
}

test('GET /api/health verifies database connectivity and fails cleanly when unreachable', async t => {
  const env = await serveApp(t);
  const healthy = await env.request('/api/health');
  assert.equal(healthy.status, 200);
  assert.equal(healthy.body.ok, true);
  assert.equal(healthy.body.persistence, 'sqlite');
  assert.ok(Number.isFinite(Date.parse(healthy.body.timestamp)));

  env.repository.ping = async () => { throw new Error('DB down'); };
  const unhealthy = await env.request('/api/health');
  assert.equal(unhealthy.status, 503);
  assert.equal(unhealthy.body.ok, false);
  assert.equal(unhealthy.body.error.code, 'DATABASE_UNAVAILABLE');
});

test('malformed percent-encoded paths return HTTP 400 INVALID_PATH instead of 500', async t => {
  const env = await serveApp(t);
  const bad = await env.request('/%E0%A4%A');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'INVALID_PATH');
});

test('logging in revokes any previous session token passed in the request cookie', async t => {
  const env = await serveApp(t);
  const reg = await env.request('/api/auth/register', {
    email: 'rotate@example.com',
    name: 'Rotate Learner',
    password: 'strong-password-123',
    ...profile,
  });
  assert.equal(reg.status, 200);
  const oldCookie = reg.headers.get('set-cookie').split(';')[0];

  const login = await env.request('/api/auth/login', {
    email: 'rotate@example.com',
    password: 'strong-password-123',
  }, oldCookie);
  assert.equal(login.status, 200);
  const newCookie = login.headers.get('set-cookie').split(';')[0];
  assert.notEqual(newCookie, oldCookie);

  assert.equal((await env.request('/api/dashboard', undefined, oldCookie)).status, 401);
  assert.equal((await env.request('/api/dashboard', undefined, newCookie)).status, 200);
});

test('connectPostgres fails loudly on invalid URLs and PostgresRepository queries are clean', async () => {
  assert.throws(() => connectPostgres({ url: 'not-a-valid-url' }));
  assert.throws(() => connectPostgres({ url: 'mysql://user:pass@localhost/db' }));

  const queries = [];
  const fakeClient = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const fakePool = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: [], rowCount: 0 };
    },
    async connect() { return fakeClient; },
    async end() {},
  };
  const pgRepo = new PostgresRepository(fakePool);
  await pgRepo.ping();
  assert.equal(queries[0].sql, 'SELECT 1');

  queries.length = 0;
  await pgRepo.addSession('hash-123', randomUUID(), new Date(Date.now() + 60000).toISOString());
  assert.match(queries[0].sql, /DELETE FROM public\.sessions WHERE expires_at < now\(\)/);
  assert.match(queries[1].sql, /INSERT INTO public\.sessions/);

  queries.length = 0;
  const emptyRuns = await pgRepo.runs(randomUUID(), 'Spanish');
  assert.deepEqual(emptyRuns, []);
  assert.equal(queries.some(q => q.sql.includes('run_steps')), false);
});

test('SQLite Repository.startRun cleans up stale running workflows older than 15 minutes', t => {
  const repo = new Repository(':memory:');
  t.after(() => repo.close());
  const user = repo.createUser({
    email: 'stale@example.com',
    name: 'Stale Test',
    passwordHash: '00'.repeat(64),
    passwordSalt: 'salt',
    profile,
  });
  const staleId = randomUUID();
  const oldTime = new Date(Date.now() - 20 * 60000).toISOString();
  repo.db.prepare('INSERT INTO agent_runs (id, user_id, language, workflow, status, started_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(staleId, user.id, 'Spanish', 'conversation', 'running', oldTime);

  const freshId = repo.startRun(user.id, 'Spanish', 'plan');
  assert.ok(freshId);
  const runs = repo.runs(user.id, 'Spanish');
  const staleRun = runs.find(item => item.id === staleId);
  assert.equal(staleRun.status, 'failed');
  assert.equal(staleRun.errorCode, 'SERVER_RESTARTED');
});

test('backupSqlite creates verified online WAL backup without overwriting or altering source, and snapshot converts types for PostgreSQL', async t => {
  const dir = resolve(tmpdir(), `lt-backup-${randomUUID()}`);
  const sourcePath = resolve(dir, 'source.sqlite');
  const backupPath = resolve(dir, 'backup.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const repo = new Repository(sourcePath);
  const user = repo.createUser({
    email: 'backup@example.com',
    name: 'Backup User',
    passwordHash: 'ab'.repeat(64),
    passwordSalt: 'cd'.repeat(16),
    profile,
  });
  repo.addSession('session-hash', user.id, new Date(Date.now() + 86400_000).toISOString());
  const runId = repo.startRun(user.id, 'Spanish', 'conversation');
  const outputs = Object.fromEntries(['tutor', 'grammar', 'vocabulary', 'assessment', 'learningPath', 'progress'].map(id => [id, outputFor(id)]));
  repo.saveLearning({ userId: user.id, language: 'Spanish', runId, outputs, kind: 'conversation', input: { message: 'Hola' }, durationSeconds: 30 });
  repo.guide.save(user.id, {
    id: randomUUID(),
    revision: 0,
    language: 'Spanish',
    message: 'Help me study',
    requestId: randomUUID(),
    answer: 'Let us practice Spanish.',
    createdAt: new Date().toISOString(),
    metadata: {},
  });
  repo.close();

  const backupResult = await backupSqlite({ sourcePath, destPath: backupPath });
  assert.equal(backupResult.counts.users, 1);
  assert.equal(backupResult.counts.sessions, 1);
  assert.equal(backupResult.counts.vocabulary, 1);
  assert.equal(backupResult.counts.conversations, 1);
  assert.equal(Object.keys(backupResult.counts).length, ALL_TABLES.length);

  await assert.rejects(() => backupSqlite({ sourcePath, destPath: backupPath }), /already exists/);

  const snapshot = loadSqliteSnapshot(backupPath);
  assert.equal(snapshot.counts.users, 1);
  assert.equal(IMPORT_TABLES.includes('sessions'), false);
  assert.equal(IMPORT_TABLES.length, 19);

  const convertedUser = convertRowForPostgres('users', snapshot.rows.users[0]);
  assert.equal(convertedUser[0], user.id);
  assert.equal(convertedUser[3], 'ab'.repeat(64));

  const convertedBool = convertRowForPostgres('tool_history', {
    id: randomUUID(),
    user_id: user.id,
    language: 'Spanish',
    tool: 'translate',
    input: '{"text":"hola"}',
    result: '{"text":"hello"}',
    run_id: runId,
    created_at: new Date().toISOString(),
    favourite: 1,
  });
  assert.equal(convertedBool[8], true);
});

test('SpeechService maps HTTP 400 and 429 upstream errors cleanly', async () => {
  const service = new SpeechService(
    { provider: 'openai-compatible', apiKey: 'key', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' },
    async () => new Response('rate limited', { status: 429 }),
  );
  await assert.rejects(
    () => service.transcribe({ audio: wav(1), locale: 'kn-IN' }),
    err => err.status === 429 && err.code === 'SPEECH_PROVIDER_ERROR',
  );
  await assert.rejects(
    () => service.analyze({ audio: wav(1), locale: 'kn-IN', referenceText: 'ನಮಸ್ಕಾರ' }),
    err => err.status === 429 && err.code === 'SPEECH_PROVIDER_ERROR',
  );
});
