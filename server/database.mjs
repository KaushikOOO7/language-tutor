import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { AppError } from './errors.mjs';
import { SQLiteGuideStore, searchPattern } from './guide-store.mjs';
import { languageProfileValues, learningWrites } from './learning/commit.mjs';
import { summarizeActivity, summarizeLearning } from './learning/analytics.mjs';
import { translationTools } from '../public/catalog.js';
import { languageMap } from '../public/languages.js';

const parse = (value, fallback = null) => value ? JSON.parse(value) : fallback;
const now = () => new Date().toISOString();

export class Repository {
  constructor(path) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
        password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, native_language TEXT NOT NULL, level TEXT NOT NULL,
        goal TEXT NOT NULL, daily_minutes INTEGER NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS language_profiles (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, language TEXT NOT NULL,
        native_language TEXT NOT NULL, level TEXT NOT NULL, goal TEXT NOT NULL, daily_minutes INTEGER NOT NULL,
        preferences TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL, PRIMARY KEY(user_id, language)
      );
      INSERT OR IGNORE INTO language_profiles SELECT user_id, language, native_language, level, goal, daily_minutes, '{}', updated_at FROM profiles;
      CREATE TABLE IF NOT EXISTS user_preferences (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, preferences TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tool_history (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, tool TEXT NOT NULL, input TEXT NOT NULL, result TEXT NOT NULL,
        run_id TEXT NOT NULL REFERENCES agent_runs(id), created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS communication_sessions (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language_a TEXT NOT NULL, language_b TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS communication_turns (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES communication_sessions(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, speaker TEXT NOT NULL,
        source_language TEXT NOT NULL, target_language TEXT NOT NULL, transcript TEXT NOT NULL,
        translation TEXT NOT NULL, explanation TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL,
        created_at TEXT NOT NULL, completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS attempts (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, kind TEXT NOT NULL, activity_id TEXT REFERENCES activities(id),
        input TEXT NOT NULL, result TEXT NOT NULL, score REAL, duration_seconds INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vocabulary (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, term TEXT NOT NULL, normalized_term TEXT NOT NULL,
        translation TEXT NOT NULL, example TEXT NOT NULL, tags TEXT NOT NULL,
        ease REAL NOT NULL DEFAULT 2.5, repetitions INTEGER NOT NULL DEFAULT 0,
        interval_days REAL NOT NULL DEFAULT 0, due_at TEXT NOT NULL, created_at TEXT NOT NULL,
        UNIQUE(user_id, language, normalized_term)
      );
      CREATE TABLE IF NOT EXISTS reviews (
        id TEXT PRIMARY KEY, word_id TEXT NOT NULL REFERENCES vocabulary(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        rating TEXT NOT NULL, scheduled_days REAL NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS learning_plans (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, plan TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS learner_insights (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, language TEXT NOT NULL,
        insights TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id, language)
      );
      CREATE TABLE IF NOT EXISTS agent_memories (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, language TEXT NOT NULL,
        agent TEXT NOT NULL, memory TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY(user_id, language, agent)
      );
      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        language TEXT NOT NULL, workflow TEXT NOT NULL, status TEXT NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, error_code TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON agent_runs(user_id, language) WHERE status = 'running';
      CREATE TABLE IF NOT EXISTS run_steps (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        agent TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
        finished_at TEXT, output TEXT, error_code TEXT
      );
      CREATE INDEX IF NOT EXISTS attempt_history ON attempts(user_id, language, created_at);
      CREATE INDEX IF NOT EXISTS due_vocabulary ON vocabulary(user_id, language, due_at);
      CREATE INDEX IF NOT EXISTS conversation_history ON messages(user_id, language, created_at);
      CREATE INDEX IF NOT EXISTS run_history ON agent_runs(user_id, started_at);
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE (id, user_id)
      );
      CREATE INDEX IF NOT EXISTS guide_history ON conversations(user_id, updated_at DESC, id DESC);
    `);
    this.transaction(() => {
      const columns = this.db.prepare('PRAGMA table_info(messages)').all().map(row => row.name);
      if (!columns.includes('conversation_id')) {
        this.db.exec(`ALTER TABLE messages ADD COLUMN conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE;
          ALTER TABLE messages ADD COLUMN position INTEGER;
          ALTER TABLE messages ADD COLUMN metadata TEXT;
          ALTER TABLE messages ADD COLUMN updated_at TEXT;`);
      }
      if (!columns.includes('tutor_sections')) this.db.exec('ALTER TABLE messages ADD COLUMN tutor_sections TEXT;');
      const toolColumns = this.db.prepare('PRAGMA table_info(tool_history)').all().map(row => row.name);
      if (!toolColumns.includes('favourite')) this.db.exec('ALTER TABLE tool_history ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0;');
      this.db.exec(`CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE, title TEXT NOT NULL,
        created_at TEXT NOT NULL, read_at TEXT, UNIQUE(user_id, activity_id)
      );
        CREATE INDEX IF NOT EXISTS notification_history ON notifications(user_id, created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS user_tool_history ON tool_history(user_id, tool, created_at DESC, id DESC);`);
      this.db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS guide_message_order ON messages(conversation_id, position) WHERE conversation_id IS NOT NULL;
        PRAGMA user_version = 4;`);
    });
    this.guide = new SQLiteGuideStore(this);
  }
  close() { this.db.close(); }
  ping() { this.db.prepare('SELECT 1').get(); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  recoverInterruptedRuns() {
    this.transaction(() => {
      this.db.prepare("UPDATE run_steps SET status = 'failed', finished_at = ?, error_code = 'SERVER_RESTARTED' WHERE status = 'running'").run(now());
      this.db.prepare("UPDATE agent_runs SET status = 'failed', finished_at = ?, error_code = 'SERVER_RESTARTED' WHERE status = 'running'").run(now());
    });
  }
  userByEmail(email) { return this.db.prepare('SELECT * FROM users WHERE email = ?').get(email); }
  user(id) { return this.db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?').get(id); }
  createUser({ email, name, passwordHash, passwordSalt, profile }) {
    const id = randomUUID();
    this.transaction(() => {
      this.db.prepare('INSERT INTO users VALUES (?, ?, ?, ?, ?, ?)').run(id, email, name, passwordHash, passwordSalt, now());
      this.db.prepare('INSERT INTO profiles VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, profile.language, profile.nativeLanguage, profile.level, profile.goal, profile.dailyMinutes, now());
      this.storeLanguageProfile(id, profile);
    });
    return this.user(id);
  }
  profile(userId, language) {
    const active = this.db.prepare('SELECT * FROM profiles WHERE user_id = ?').get(userId);
    const selected = language || active.language;
    const saved = this.db.prepare('SELECT * FROM language_profiles WHERE user_id = ? AND language = ?').get(userId, selected);
    const row = saved || active;
    return { language: selected, nativeLanguage: row.native_language, level: row.level, goal: row.goal, dailyMinutes: row.daily_minutes,
      dialect: '', accent: languageMap[selected]?.locale || '', teachingStyle: 'supportive', trainingFocus: 'general', ...parse(saved?.preferences, {}) };
  }
  storeLanguageProfile(userId, profile) {
    this.db.prepare(`INSERT INTO language_profiles VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, language)
      DO UPDATE SET native_language = excluded.native_language, level = excluded.level, goal = excluded.goal,
      daily_minutes = excluded.daily_minutes, preferences = excluded.preferences, updated_at = excluded.updated_at`)
      .run(...languageProfileValues(userId, profile), now());
  }
  profiles(userId, today) {
    return this.db.prepare('SELECT language FROM language_profiles WHERE user_id = ? ORDER BY updated_at DESC').all(userId)
      .map(row => ({ ...this.profile(userId, row.language), stats: this.stats(userId, row.language, today) }));
  }
  assertProfileEditable(userId) {
    if (this.db.prepare("SELECT 1 FROM agent_runs WHERE user_id = ? AND status = 'running'").get(userId)) {
      throw new AppError(409, 'WORKFLOW_BUSY', 'Wait for the current workflow to finish before changing your language profiles.');
    }
  }
  addProfile(userId, profile) {
    this.assertProfileEditable(userId); this.storeLanguageProfile(userId, profile); return this.profile(userId, profile.language);
  }
  selectProfile(userId, language) {
    this.assertProfileEditable(userId);
    if (!this.db.prepare('SELECT 1 FROM language_profiles WHERE user_id = ? AND language = ?').get(userId, language)) {
      throw new AppError(404, 'PROFILE_NOT_FOUND', 'Add this language profile before switching to it.');
    }
    return this.updateProfile(userId, this.profile(userId, language));
  }
  preferences(userId) {
    const row = this.db.prepare('SELECT preferences FROM user_preferences WHERE user_id = ?').get(userId);
    return { theme: 'system', translationSource: 'Auto', translationTarget: this.profile(userId).language, learnFromTools: true, ...parse(row?.preferences, {}) };
  }
  updatePreferences(userId, preferences) {
    this.db.prepare('INSERT INTO user_preferences VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET preferences = excluded.preferences, updated_at = excluded.updated_at')
      .run(userId, JSON.stringify({ ...this.preferences(userId), ...preferences }), now());
    return this.preferences(userId);
  }
  updateProfile(userId, profile) {
    if (this.db.prepare("SELECT 1 FROM agent_runs WHERE user_id = ? AND status = 'running'").get(userId)) {
      throw new AppError(409, 'WORKFLOW_BUSY', 'Wait for the current activity to finish before changing your learning preferences.');
    }
    this.transaction(() => {
      this.db.prepare('UPDATE profiles SET language = ?, native_language = ?, level = ?, goal = ?, daily_minutes = ?, updated_at = ? WHERE user_id = ?')
        .run(profile.language, profile.nativeLanguage, profile.level, profile.goal, profile.dailyMinutes, now(), userId);
      this.storeLanguageProfile(userId, profile);
    });
    return this.profile(userId);
  }
  addSession(tokenHash, userId, expiresAt) {
    this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);
  }
  session(tokenHash) {
    return this.db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, now());
  }
  removeSession(tokenHash) { this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); }
  conversation(userId, language) {
    return this.db.prepare('SELECT role, content, created_at, tutor_sections FROM (SELECT rowid AS seq, role, content, created_at, tutor_sections FROM messages WHERE user_id = ? AND language = ? AND conversation_id IS NULL ORDER BY rowid DESC LIMIT 20) ORDER BY seq')
      .all(userId, language).map(({ tutor_sections, ...row }) => ({ ...row, ...(tutor_sections ? { sections: parse(tutor_sections) } : {}) }));
  }
  plan(userId, language) {
    const row = this.db.prepare('SELECT * FROM learning_plans WHERE user_id = ? AND language = ? ORDER BY rowid DESC LIMIT 1').get(userId, language);
    return row ? { id: row.id, createdAt: row.created_at, ...parse(row.plan) } : null;
  }
  insights(userId, language) {
    const row = this.db.prepare('SELECT insights FROM learner_insights WHERE user_id = ? AND language = ?').get(userId, language);
    if (!row) return null;
    const { memory, ...insights } = parse(row.insights);
    return insights;
  }
  vocabulary(userId, language) {
    return this.db.prepare(`SELECT v.*, coalesce(r.review_count, 0) AS review_count FROM vocabulary v
      LEFT JOIN (SELECT word_id, count(*) AS review_count FROM reviews WHERE user_id = ? GROUP BY word_id) r ON r.word_id = v.id
      WHERE v.user_id = ? AND v.language = ? ORDER BY v.due_at LIMIT 300`).all(userId, userId, language)
      .map(row => ({ id: row.id, term: row.term, translation: row.translation, example: row.example,
        tags: parse(row.tags, []), dueAt: row.due_at, reviewCount: row.review_count, repetitions: row.repetitions, intervalDays: row.interval_days, ease: row.ease }));
  }
  word(userId, language, wordId) {
    const row = this.db.prepare('SELECT * FROM vocabulary WHERE id = ? AND user_id = ? AND language = ?').get(wordId, userId, language);
    if (!row) throw new AppError(404, 'WORD_NOT_FOUND', 'This vocabulary word was not found.');
    return row;
  }
  dailyActivity(userId, language) {
    return this.db.prepare(`SELECT substr(created_at, 1, 10) AS day, count(*) AS attempts, sum(duration_seconds) AS seconds
      FROM attempts WHERE user_id = ? AND language = ? GROUP BY day`).all(userId, language);
  }
  stats(userId, language, today = Date.now()) {
    const summary = summarizeActivity(this.dailyActivity(userId, language), today);
    const counts = this.db.prepare(`SELECT count(*) AS totalWords, count(CASE WHEN due_at <= ? THEN 1 END) AS dueWords,
      count(CASE WHEN repetitions >= 3 THEN 1 END) AS practicedWords FROM vocabulary WHERE user_id = ? AND language = ?`)
      .get(new Date(today).toISOString(), userId, language);
    const { totalReviews } = this.db.prepare(`SELECT count(*) AS totalReviews FROM reviews r
      JOIN vocabulary v ON v.id = r.word_id AND v.user_id = r.user_id WHERE v.user_id = ? AND v.language = ?`).get(userId, language);
    const recentScores = this.db.prepare(`SELECT score, kind, created_at AS date FROM attempts
      WHERE user_id = ? AND language = ? AND score IS NOT NULL ORDER BY created_at DESC, rowid DESC LIMIT 7`).all(userId, language);
    return { ...counts, totalReviews, sessions: summary.sessions, streak: summary.streak, weeklyMinutes: summary.weekly.minutes,
      weeklySeconds: summary.weekly.seconds, week: summary.week, recentScores };
  }
  analytics(userId, profile, dueWords, today = Date.now()) {
    const scope = [userId, profile.language];
    const timestamp = new Date(today).toISOString();
    const activity = this.dailyActivity(...scope);
    const evidence = this.db.prepare(`SELECT a.kind, a.result, a.created_at, json_extract(l.content, '$.skill') AS skill
      FROM attempts a LEFT JOIN activities l ON l.id = a.activity_id AND l.user_id = a.user_id AND l.language = a.language
      WHERE a.user_id = ? AND a.language = ? AND a.created_at >= date(?, 'start of month', '-1 month')
        AND a.kind IN ('quiz','speaking','listening','writing')`).all(...scope, timestamp);
    const words = this.db.prepare("SELECT count(*) AS total FROM vocabulary WHERE user_id = ? AND language = ? AND created_at >= date(?, 'start of month')").get(...scope, timestamp).total;
    const lessons = this.db.prepare("SELECT count(*) AS total FROM activities WHERE user_id = ? AND language = ? AND kind = 'lesson' AND completed_at IS NOT NULL").get(...scope).total;
    const grammarChecks = this.db.prepare("SELECT count(*) AS total FROM tool_history WHERE user_id = ? AND language = ? AND tool = 'grammar-check'").get(...scope).total;
    const upcoming = this.db.prepare("SELECT id, content FROM activities WHERE user_id = ? AND language = ? AND kind = 'lesson' AND completed_at IS NULL ORDER BY rowid DESC LIMIT 1").get(...scope);
    return summarizeLearning({ activity, evidence, words, lessons, dueWords, grammarChecks, upcoming, profile, today });
  }
  notifications(userId, offset = 0, language = null) {
    const scope = [userId, language, language];
    const owned = `FROM notifications n JOIN activities a ON a.id = n.activity_id AND a.user_id = n.user_id
      WHERE n.user_id = ? AND (? IS NULL OR a.language = ?)`;
    const rows = this.db.prepare(`SELECT n.id, n.title, n.created_at AS createdAt, n.read_at AS readAt
      ${owned} ORDER BY n.created_at DESC, n.id DESC LIMIT 21 OFFSET ?`).all(...scope, offset);
    const unread = this.db.prepare(`SELECT count(*) AS total ${owned} AND n.read_at IS NULL`).get(...scope).total;
    return { notifications: rows.slice(0, 20), unread, nextOffset: rows.length > 20 ? offset + 20 : null };
  }
  readNotification(userId, id) {
    if (!this.db.prepare('UPDATE notifications SET read_at = coalesce(read_at, ?) WHERE id = ? AND user_id = ?').run(now(), id, userId).changes) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'This notification was not found.');
    }
  }
  translations(userId, { query, offset, favourites }) {
    const pattern = searchPattern(query);
    const rows = this.db.prepare(`SELECT * FROM tool_history WHERE user_id = ? AND tool IN (${translationTools.map(() => '?').join(',')})
      AND (? = 0 OR favourite = 1) AND (? = '' OR lower(input) LIKE lower(?) ESCAPE '\\' OR lower(result) LIKE lower(?) ESCAPE '\\')
      ORDER BY created_at DESC, id DESC LIMIT 21 OFFSET ?`).all(userId, ...translationTools, Number(favourites), query, pattern, pattern, offset);
    return { translations: rows.slice(0, 20).map(mapToolRecord), nextOffset: rows.length > 20 ? offset + 20 : null };
  }
  favouriteTranslation(userId, id, favourite) {
    const changed = this.db.prepare(`UPDATE tool_history SET favourite = ? WHERE id = ? AND user_id = ?
      AND tool IN (${translationTools.map(() => '?').join(',')})`).run(Number(favourite), id, userId, ...translationTools).changes;
    if (!changed) throw new AppError(404, 'TRANSLATION_NOT_FOUND', 'This translation was not found.');
  }
  attempts(userId, language) {
    return this.db.prepare('SELECT id, activity_id, kind, result, score, created_at FROM attempts WHERE user_id = ? AND language = ? ORDER BY rowid DESC LIMIT 12')
      .all(userId, language).map(row => ({ id: row.id, activityId: row.activity_id, kind: row.kind, result: parse(row.result), score: row.score, createdAt: row.created_at }));
  }
  context(userId, language, agent) {
    const profile = this.profile(userId, language);
    const history = this.attempts(userId, language).slice(0, 6).map(attempt => ({ kind: attempt.kind, score: attempt.score, createdAt: attempt.createdAt,
      assessment: attempt.result.assessment, grammar: attempt.result.grammar ? { corrections: attempt.result.grammar.corrections } : undefined,
      progress: attempt.result.progress }));
    const memory = this.db.prepare('SELECT memory FROM agent_memories WHERE user_id = ? AND language = ? AND agent = ?').get(userId, language, agent);
    return { profile, statistics: this.stats(userId, language), recentPerformance: history,
      conversation: this.conversation(userId, language), learningPlan: this.plan(userId, language),
      vocabulary: this.vocabulary(userId, language).slice(0, 30), agentMemory: parse(memory?.memory, []) };
  }
  activity(userId, language, activityId) {
    const row = this.db.prepare('SELECT * FROM activities WHERE id = ? AND user_id = ? AND language = ?').get(activityId, userId, language);
    if (!row) throw new AppError(404, 'ACTIVITY_NOT_FOUND', 'This activity was not found.');
    return { id: row.id, kind: row.kind, content: parse(row.content), createdAt: row.created_at, completedAt: row.completed_at };
  }
  latestActivity(userId, language) {
    const row = this.db.prepare('SELECT id FROM activities WHERE user_id = ? AND language = ? ORDER BY rowid DESC LIMIT 1').get(userId, language);
    return row ? this.activity(userId, language, row.id) : null;
  }
  startRun(userId, language, workflow) {
    const id = randomUUID();
    const staleBefore = new Date(Date.now() - 15 * 60000).toISOString();
    try {
      this.transaction(() => {
        this.db.prepare(`UPDATE run_steps SET status = 'failed', finished_at = ?, error_code = 'SERVER_RESTARTED'
          WHERE status = 'running' AND run_id IN (SELECT id FROM agent_runs WHERE user_id = ? AND language = ? AND status = 'running' AND started_at < ?)`)
          .run(now(), userId, language, staleBefore);
        this.db.prepare(`UPDATE agent_runs SET status = 'failed', finished_at = ?, error_code = 'SERVER_RESTARTED'
          WHERE user_id = ? AND language = ? AND status = 'running' AND started_at < ?`)
          .run(now(), userId, language, staleBefore);
        this.db.prepare('INSERT INTO agent_runs (id, user_id, language, workflow, status, started_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, userId, language, workflow, 'running', now());
      });
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) throw new AppError(409, 'WORKFLOW_BUSY', 'Another agent workflow is running. Please wait for it to finish.');
      throw error;
    }
    return id;
  }
  startStep(runId, agent) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO run_steps (id, run_id, agent, status, started_at) VALUES (?, ?, ?, ?, ?)').run(id, runId, agent, 'running', now());
    return id;
  }
  finishStep(id, output, errorCode) {
    this.db.prepare('UPDATE run_steps SET status = ?, finished_at = ?, output = ?, error_code = ? WHERE id = ?')
      .run(errorCode ? 'failed' : 'completed', now(), output ? JSON.stringify(output) : null, errorCode || null, id);
  }
  finishRun(id, errorCode) {
    this.db.prepare('UPDATE agent_runs SET status = ?, finished_at = ?, error_code = ? WHERE id = ?')
      .run(errorCode ? 'failed' : 'completed', now(), errorCode || null, id);
  }
  runs(userId, language) {
    const rows = language ? this.db.prepare('SELECT * FROM agent_runs WHERE user_id = ? AND language = ? ORDER BY rowid DESC LIMIT 20').all(userId, language)
      : this.db.prepare('SELECT * FROM agent_runs WHERE user_id = ? ORDER BY rowid DESC LIMIT 20').all(userId);
    return rows.map(row => ({ id: row.id, language: row.language, workflow: row.workflow, status: row.status, startedAt: row.started_at, finishedAt: row.finished_at, errorCode: row.error_code,
        steps: this.db.prepare('SELECT agent, status, started_at, finished_at, error_code FROM run_steps WHERE run_id = ? ORDER BY rowid').all(row.id)
          .map(step => ({ agent: step.agent, status: step.status, startedAt: step.started_at, finishedAt: step.finished_at, errorCode: step.error_code })) }));
  }
  toolHistory(userId, language = null) {
    return this.db.prepare(`SELECT id, language, tool, input, result, created_at, favourite FROM tool_history
      WHERE user_id = ? AND (? IS NULL OR language = ?) ORDER BY rowid DESC LIMIT 15`).all(userId, language, language)
      .map(mapToolRecord);
  }
  communication(userId, id) {
    const row = this.db.prepare('SELECT * FROM communication_sessions WHERE id = ? AND user_id = ?').get(id, userId);
    if (!row) throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'This conversation translation session was not found.');
    const turns = this.db.prepare('SELECT speaker, source_language AS sourceLanguage, target_language AS targetLanguage, transcript, translation, explanation FROM (SELECT rowid AS seq, * FROM communication_turns WHERE session_id = ? AND user_id = ? ORDER BY rowid DESC LIMIT 20) ORDER BY seq').all(id, userId);
    return { id: row.id, languageA: row.language_a, languageB: row.language_b, turns };
  }
  search(userId, query) {
    const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
    const words = this.db.prepare("SELECT id, language, term, translation FROM vocabulary WHERE user_id = ? AND (term LIKE ? ESCAPE '\\' OR translation LIKE ? ESCAPE '\\') LIMIT 15").all(userId, pattern, pattern)
      .map(row => ({ type: 'word', id: row.id, title: row.term, description: `${row.language} · ${row.translation}`, route: 'vocabulary', language: row.language }));
    const lessons = this.db.prepare("SELECT id, language, kind, content FROM activities WHERE user_id = ? AND content LIKE ? ESCAPE '\\' ORDER BY rowid DESC LIMIT 15").all(userId, pattern)
      .map(row => ({ type: 'lesson', id: row.id, title: parse(row.content).title, description: `${row.language} · ${row.kind}`, route: 'practice', language: row.language }));
    return [...words, ...lessons];
  }
  saveLearning(input) {
    return this.transaction(() => {
      const writes = learningWrites(input);
      let step = writes.next();
      while (!step.done) {
        const [sql, values, mustChange] = step.value;
        const { changes } = this.db.prepare(sql).run(...values);
        if (mustChange && !changes) throw new AppError(409, 'LEARNING_CHANGED', 'This activity or review has already been updated.');
        step = writes.next();
      }
      return step.value;
    });
  }
}

function mapToolRecord(row) {
  return { id: row.id, language: row.language, tool: row.tool, input: parse(row.input), result: parse(row.result), createdAt: row.created_at, favourite: Boolean(row.favourite) };
}

export function publicActivity(activity) {
  if (!activity) return null;
  return { ...activity, content: { ...activity.content, memory: undefined,
    questions: activity.content.questions.map(({ prompt, options }) => ({ prompt, options })) } };
}
