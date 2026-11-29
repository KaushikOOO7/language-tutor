import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { rmSync } from 'node:fs';
import { Repository } from '../server/database.mjs';
import { MESSAGE_LIMIT } from '../server/guide-store.mjs';
import { outputFor, profile } from './fixtures.mjs';
import { escapeHTML } from '../public/views.js';

test('learning data survives a database restart and interrupted runs recover as failed', t => {
  const path = resolve(tmpdir(), `language-tutor-${randomUUID()}.sqlite`);
  let repo = new Repository(path);
  t.after(() => {
    repo.close();
    for (const file of [path, path + '-wal', path + '-shm']) rmSync(file, { force: true });
  });
  const user = repo.createUser({ email: 'persistent@example.com', name: 'Persistent', passwordHash: '00'.repeat(64), passwordSalt: 'test', profile });
  const run = repo.startRun(user.id, 'Spanish', 'conversation');
  const outputs = Object.fromEntries(['tutor', 'grammar', 'vocabulary', 'assessment', 'learningPath', 'progress'].map(id => [id, outputFor(id)]));
  repo.saveLearning({ userId: user.id, language: 'Spanish', runId: run, outputs, kind: 'conversation', input: { message: 'Yo tener café' }, durationSeconds: 60 });
  const interrupted = repo.startRun(user.id, 'Spanish', 'plan'); repo.startStep(interrupted, 'learningPath');
  repo.close(); repo = new Repository(path); repo.recoverInterruptedRuns();
  assert.equal(repo.conversation(user.id, 'Spanish').length, 2);
  assert.equal(repo.vocabulary(user.id, 'Spanish').length, 1);
  assert.equal(repo.stats(user.id, 'Spanish').sessions, 1);
  assert.equal(repo.insights(user.id, 'Spanish').recommendation.kind, 'quiz');
  assert.equal(repo.context(user.id, 'Spanish', 'tutor').agentMemory.length, 1);
  const recovered = repo.runs(user.id, 'Spanish').find(item => item.id === interrupted);
  assert.equal(recovered.status, 'failed'); assert.equal(recovered.steps[0].errorCode, 'SERVER_RESTARTED');
  assert.ok(repo.startRun(user.id, 'Spanish', 'plan'));
});

test('AI text is escaped before rendering into the interface', () => {
  assert.equal(escapeHTML('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escapeHTML("<script>'&'</script>"), '&lt;script&gt;&#39;&amp;&#39;&lt;/script&gt;');
});

test('LinguaGuide preserves mixed-language history after reopening SQLite and scopes context before pagination', t => {
  const path = resolve(tmpdir(), `language-tutor-guide-${randomUUID()}.sqlite`);
  let repo = new Repository(path);
  t.after(() => {
    repo.close();
    for (const file of [path, path + '-wal', path + '-shm']) rmSync(file, { force: true });
  });
  const { id: userId } = repo.createUser({ email: 'guide@example.com', name: 'Learner', passwordHash: '00'.repeat(64), passwordSalt: 'test', profile });
  const id = randomUUID();
  const save = (revision, language, message) => repo.guide.save(userId, { id, revision, language, message,
    requestId: randomUUID(), answer: 'Saved guide reply.', createdAt: new Date().toISOString(), metadata: {} });
  const first = save(0, 'Spanish', 'An earlier Spanish turn.');
  const frenchPairs = Math.ceil(MESSAGE_LIMIT / 2);
  for (let index = 0; index < frenchPairs; index++) save(index + 1, 'French', `French turn ${index + 1}.`);

  repo.close();
  repo = new Repository(path);
  const latest = repo.guide.get(userId, id);
  assert.equal(latest.conversation.revision, frenchPairs + 1);
  assert.equal(latest.messages.length, MESSAGE_LIMIT);
  assert.ok(latest.messages.every(row => row.language === 'French'));
  assert.deepEqual(repo.guide.get(userId, id, latest.before).messages, first.messages);
  assert.deepEqual(repo.guide.get(userId, id, null, 'Spanish').messages, first.messages);
  assert.deepEqual(repo.guide.list(userId, { query: 'Spanish turn', offset: 0 }).conversations.map(row => row.id), [id]);
});
