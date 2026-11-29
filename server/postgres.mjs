import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { AppError } from './errors.mjs';
import { languageMap } from '../public/languages.js';
import { translationTools } from '../public/catalog.js';
import { languageProfileValues, learningWrites } from './learning/commit.mjs';
import { summarizeActivity, summarizeLearning } from './learning/analytics.mjs';
import { PostgresGuideStore } from './postgres-guide.mjs';
import { decode, searchPattern, timestamp } from './guide-store.mjs';

const now = () => new Date().toISOString();
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const first = async (db, sql, values = []) => (await db.query(sql, values)).rows[0];
const all = async (db, sql, values = []) => (await db.query(sql, values)).rows;
const sort = 'created_at DESC, id DESC';
const scoped = 'user_id = $1 AND language = $2';
const profileFields = 'language, native_language, level, goal, daily_minutes, updated_at';
const missing = (code, message) => new AppError(404, code, message);
const toolRecord = row => ({ id: row.id, language: row.language, tool: row.tool, input: row.input, result: row.result,
  favourite: row.favourite, createdAt: timestamp(row.created_at) });
const activityRecord = row => row ? { id: row.id, kind: row.kind, content: row.content,
  createdAt: timestamp(row.created_at), completedAt: timestamp(row.completed_at) } : null;
const profileRecord = (row, language) => ({ language, nativeLanguage: row.native_language, level: row.level, goal: row.goal, dailyMinutes: row.daily_minutes,
  dialect: '', accent: languageMap[language]?.locale || '', teachingStyle: 'supportive', trainingFocus: 'general', ...row.preferences });
const normalizedUser = row => row && ({ ...row, created_at: timestamp(row.created_at) });

export function connectPostgres({ url, ca, secure = true }) {
  const connection = new URL(url);
  if (!['postgres:', 'postgresql:'].includes(connection.protocol)) throw new Error('SUPABASE_DB_URL must be a PostgreSQL connection URL.');
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) connection.searchParams.delete(key);
  const pool = new pg.Pool({ connectionString: connection.href, ssl: secure ? { rejectUnauthorized: true, ...(ca ? { ca } : {}) } : false,
    max: 10, connectionTimeoutMillis: 8000, statement_timeout: 30000 });
  pool.on('error', error => console.error('Idle database connection failed:', error.code || error.name));
  return new PostgresRepository(pool);
}

export class PostgresRepository {
  constructor(pool) {
    this.pool = pool;
    this.guide = new PostgresGuideStore(this);
  }
  close() { return this.pool.end(); }
  async ping() { await this.pool.query('SELECT 1'); }
  async transaction(operation, userId) {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL search_path TO pg_catalog, public');
      if (userId) {
        await client.query('SET LOCAL ROLE language_tutor_app');
        await client.query("SELECT set_config('app.learner_id', $1, true)", [userId]);
      }
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); }
      catch { discard = true; }
      throw error;
    } finally { client.release(discard); }
  }
  async withClient(operation, userId) {
    return this.transaction(operation, userId);
  }

  async recoverInterruptedRuns() {
    // Leave active runs in other app processes intact. Provider workflows have a bounded timeout.
    await this.transaction(async db => {
      await db.query(`UPDATE run_steps SET status = 'failed', finished_at = now(), error_code = 'SERVER_RESTARTED'
        WHERE status = 'running' AND run_id IN (SELECT id FROM agent_runs WHERE status = 'running' AND started_at < now() - interval '15 minutes')`);
      await db.query(`UPDATE agent_runs SET status = 'failed', finished_at = now(), error_code = 'SERVER_RESTARTED'
        WHERE status = 'running' AND started_at < now() - interval '15 minutes'`);
    });
    // Fail startup if the database has not received the required migration or role grant.
    await this.withClient(db => db.query('SELECT id FROM conversations LIMIT 0'), '00000000-0000-0000-0000-000000000000');
  }
  async userByEmail(email) { return first(this.pool, 'SELECT * FROM public.users WHERE lower(email) = $1', [email.toLowerCase()]); }
  async user(id) { return normalizedUser(await first(this.pool, 'SELECT id, email, name, created_at FROM public.users WHERE id = $1', [id])); }
  async createUser({ email, name, passwordHash, passwordSalt, profile }) {
    return this.transaction(async db => {
      const user = normalizedUser(await first(db, `INSERT INTO users (id, email, name, password_hash, password_salt, created_at) VALUES ($1,$2,$3,$4,$5,$6)
        RETURNING id, email, name, created_at`, [randomUUID(), email, name, passwordHash, passwordSalt, now()]));
      await db.query(`INSERT INTO profiles (user_id, ${profileFields}) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [user.id, profile.language, profile.nativeLanguage, profile.level, profile.goal, profile.dailyMinutes, now()]);
      await this.storeProfile(db, user.id, profile);
      return user;
    });
  }
  async addSession(hash, userId, expiresAt) {
    await this.pool.query('DELETE FROM public.sessions WHERE expires_at < now()');
    await this.pool.query('INSERT INTO public.sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)', [hash, userId, expiresAt]);
  }
  session(hash) { return first(this.pool, 'SELECT user_id FROM public.sessions WHERE token_hash = $1 AND expires_at > now()', [hash]); }
  async removeSession(hash) { await this.pool.query('DELETE FROM public.sessions WHERE token_hash = $1', [hash]); }

  async profile(userId, language) { return this.withClient(db => this.getProfile(db, userId, language), userId); }
  async getProfile(db, userId, language) {
    const active = await first(db, 'SELECT * FROM profiles WHERE user_id = $1', [userId]);
    if (!active) throw missing('PROFILE_NOT_FOUND', 'This language profile was not found.');
    const selected = language || active.language;
    const saved = await first(db, `SELECT * FROM language_profiles WHERE ${scoped}`, [userId, selected]);
    return profileRecord(saved || active, selected);
  }
  async profiles(userId, today) {
    return this.withClient(async db => {
      const rows = await all(db, 'SELECT * FROM language_profiles WHERE user_id = $1 ORDER BY updated_at DESC', [userId]);
      return Promise.all(rows.map(async row => ({ ...profileRecord(row, row.language), stats: await this.getStats(db, userId, row.language, today) })));
    }, userId);
  }
  async storeProfile(db, userId, profile) {
    await db.query(`INSERT INTO language_profiles (user_id, ${profileFields.replace(', updated_at', '')}, preferences, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (user_id, language) DO UPDATE SET native_language = excluded.native_language, level = excluded.level,
        goal = excluded.goal, daily_minutes = excluded.daily_minutes, preferences = excluded.preferences, updated_at = excluded.updated_at`,
    [...languageProfileValues(userId, profile), now()]);
  }
  async lockProfile(db, userId) {
    await db.query('SELECT user_id FROM profiles WHERE user_id = $1 FOR UPDATE', [userId]);
    if (await first(db, "SELECT id FROM agent_runs WHERE user_id = $1 AND status = 'running' LIMIT 1", [userId])) {
      throw new AppError(409, 'WORKFLOW_BUSY', 'Wait for the current workflow to finish before changing your language profiles.');
    }
  }
  async addProfile(userId, profile) {
    return this.withClient(async db => {
      await this.lockProfile(db, userId);
      await this.storeProfile(db, userId, profile);
      return this.getProfile(db, userId, profile.language);
    }, userId);
  }
  async setActiveProfile(db, userId, profile) {
    await db.query(`UPDATE profiles SET language = $2, native_language = $3, level = $4, goal = $5, daily_minutes = $6, updated_at = $7 WHERE user_id = $1`,
      [userId, profile.language, profile.nativeLanguage, profile.level, profile.goal, profile.dailyMinutes, now()]);
    await this.storeProfile(db, userId, profile);
    return this.getProfile(db, userId);
  }
  async selectProfile(userId, language) {
    return this.withClient(async db => {
      await this.lockProfile(db, userId);
      const row = await first(db, `SELECT * FROM language_profiles WHERE ${scoped}`, [userId, language]);
      if (!row) throw missing('PROFILE_NOT_FOUND', 'Add this language profile before switching to it.');
      return this.setActiveProfile(db, userId, profileRecord(row, language));
    }, userId);
  }
  async updateProfile(userId, profile) {
    return this.withClient(async db => {
      await this.lockProfile(db, userId);
      return this.setActiveProfile(db, userId, profile);
    }, userId);
  }
  async getPreferences(db, userId) {
    const profile = await this.getProfile(db, userId);
    const row = await first(db, 'SELECT preferences FROM user_preferences WHERE user_id = $1', [userId]);
    return { theme: 'system', translationSource: 'Auto', translationTarget: profile.language, learnFromTools: true, ...row?.preferences };
  }
  preferences(userId) { return this.withClient(db => this.getPreferences(db, userId), userId); }
  updatePreferences(userId, preferences) {
    return this.withClient(async db => {
      await db.query(`INSERT INTO user_preferences (user_id, preferences, updated_at) VALUES ($1,$2::jsonb,now())
        ON CONFLICT (user_id) DO UPDATE SET preferences = user_preferences.preferences || excluded.preferences, updated_at = now()`,
      [userId, JSON.stringify(preferences)]);
      return this.getPreferences(db, userId);
    }, userId);
  }
  async getConversation(db, userId, language) {
    const rows = await all(db, `SELECT role, content, created_at, tutor_sections FROM messages WHERE ${scoped}
      AND conversation_id IS NULL ORDER BY created_at DESC, role, id DESC LIMIT 20`, [userId, language]);
    return rows.reverse().map(({ created_at, tutor_sections, ...row }) => ({ ...row, created_at: timestamp(created_at),
      ...(tutor_sections ? { sections: tutor_sections } : {}) }));
  }
  conversation(userId, language) { return this.withClient(db => this.getConversation(db, userId, language), userId); }
  async getPlan(db, userId, language) {
    const row = await first(db, `SELECT * FROM learning_plans WHERE ${scoped} ORDER BY ${sort} LIMIT 1`, [userId, language]);
    return row ? { id: row.id, createdAt: timestamp(row.created_at), ...row.plan } : null;
  }
  plan(userId, language) { return this.withClient(db => this.getPlan(db, userId, language), userId); }
  insights(userId, language) {
    return this.withClient(async db => {
      const row = await first(db, `SELECT insights FROM learner_insights WHERE ${scoped}`, [userId, language]);
      if (!row) return null;
      const { memory, ...insights } = row.insights;
      return insights;
    }, userId);
  }
  async getVocabulary(db, userId, language, limit = 300) {
    return (await all(db, `SELECT v.*, (SELECT count(*)::int FROM reviews r WHERE r.word_id = v.id AND r.user_id = v.user_id) AS review_count
      FROM vocabulary v WHERE v.user_id = $1 AND v.language = $2 ORDER BY due_at LIMIT $3`, [userId, language, limit]))
      .map(row => ({ id: row.id, term: row.term, translation: row.translation, example: row.example, tags: row.tags,
        dueAt: timestamp(row.due_at), reviewCount: row.review_count, repetitions: row.repetitions, intervalDays: row.interval_days, ease: row.ease }));
  }
  vocabulary(userId, language) { return this.withClient(db => this.getVocabulary(db, userId, language), userId); }
  word(userId, language, id) {
    return this.withClient(async db => {
      const row = uuid(id) && await first(db, `SELECT * FROM vocabulary WHERE ${scoped} AND id = $3`, [userId, language, id]);
      if (!row) throw missing('WORD_NOT_FOUND', 'This vocabulary word was not found.');
      return { ...row, due_at: timestamp(row.due_at) };
    }, userId);
  }
  async getStats(db, userId, language, today = Date.now()) {
    const scope = [userId, language];
    const counts = await first(db, `SELECT count(*)::int AS "totalWords", count(*) FILTER (WHERE due_at <= $3::timestamptz)::int AS "dueWords",
      count(*) FILTER (WHERE repetitions >= 3)::int AS "practicedWords" FROM vocabulary WHERE ${scoped}`, [...scope, new Date(today).toISOString()]);
    const { totalReviews } = await first(db, `SELECT count(*)::int AS "totalReviews" FROM reviews r
      JOIN vocabulary v ON v.id = r.word_id AND v.user_id = r.user_id WHERE v.user_id = $1 AND v.language = $2`, scope);
    const activity = await this.dailyRows(db, scope);
    const totals = summarizeActivity(activity, today);
    const recentScores = (await all(db, `SELECT score, kind, created_at FROM attempts WHERE ${scoped} AND score IS NOT NULL ORDER BY ${sort} LIMIT 7`, scope))
      .map(row => ({ score: row.score, kind: row.kind, date: timestamp(row.created_at) }));
    return { ...counts, totalReviews, sessions: totals.sessions, streak: totals.streak, weeklyMinutes: totals.weekly.minutes,
      weeklySeconds: totals.weekly.seconds, week: totals.week, recentScores };
  }
  stats(userId, language, today) { return this.withClient(db => this.getStats(db, userId, language, today), userId); }
  dailyRows(db, scope) {
    return all(db, `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, count(*) AS attempts, sum(duration_seconds) AS seconds
      FROM attempts WHERE ${scoped} GROUP BY day`, scope);
  }
  analytics(userId, profile, dueWords, today = Date.now()) {
    return this.withClient(async db => {
      const scope = [userId, profile.language];
      const activity = await this.dailyRows(db, scope);
      const period = [...scope, new Date(today).toISOString()];
      const evidence = await all(db, `SELECT a.kind, a.result, a.created_at, l.content ->> 'skill' AS skill
        FROM attempts a LEFT JOIN activities l ON l.id = a.activity_id AND l.user_id = a.user_id AND l.language = a.language
        WHERE a.user_id = $1 AND a.language = $2 AND a.created_at >= (date_trunc('month', $3::timestamptz AT TIME ZONE 'UTC') - interval '1 month') AT TIME ZONE 'UTC'
          AND a.kind IN ('quiz','speaking','listening','writing')`, period);
      const { words, lessons, grammarChecks } = await first(db, `SELECT
        (SELECT count(*)::int FROM vocabulary WHERE ${scoped} AND created_at >= date_trunc('month', $3::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS words,
        (SELECT count(*)::int FROM activities WHERE ${scoped} AND kind = 'lesson' AND completed_at IS NOT NULL) AS lessons,
        (SELECT count(*)::int FROM tool_history WHERE ${scoped} AND tool = 'grammar-check') AS "grammarChecks"`, period);
      const upcoming = await first(db, `SELECT id, content FROM activities WHERE ${scoped} AND kind = 'lesson' AND completed_at IS NULL ORDER BY ${sort} LIMIT 1`, scope);
      return summarizeLearning({ activity, evidence, words, lessons, dueWords, grammarChecks, upcoming, profile, today });
    }, userId);
  }
  async getAttempts(db, userId, language) {
    return (await all(db, `SELECT * FROM attempts WHERE ${scoped} ORDER BY ${sort} LIMIT 12`, [userId, language]))
      .map(row => ({ id: row.id, activityId: row.activity_id, kind: row.kind, result: row.result, score: row.score, createdAt: timestamp(row.created_at) }));
  }
  attempts(userId, language) { return this.withClient(db => this.getAttempts(db, userId, language), userId); }
  context(userId, language, agent) {
    return this.withClient(async db => {
      const profile = await this.getProfile(db, userId, language);
      const history = (await this.getAttempts(db, userId, language)).slice(0, 6).map(attempt => ({
        kind: attempt.kind, score: attempt.score, createdAt: attempt.createdAt, assessment: attempt.result.assessment,
        grammar: attempt.result.grammar && { corrections: attempt.result.grammar.corrections }, progress: attempt.result.progress,
      }));
      const memory = await first(db, `SELECT memory FROM agent_memories WHERE ${scoped} AND agent = $3`, [userId, language, agent]);
      return { profile, recentPerformance: history, agentMemory: decode(memory?.memory, []),
        statistics: await this.getStats(db, userId, language), conversation: await this.getConversation(db, userId, language),
        learningPlan: await this.getPlan(db, userId, language), vocabulary: await this.getVocabulary(db, userId, language, 30) };
    }, userId);
  }
  activity(userId, language, id) {
    return this.withClient(async db => {
      const row = uuid(id) && await first(db, `SELECT * FROM activities WHERE ${scoped} AND id = $3`, [userId, language, id]);
      if (!row) throw missing('ACTIVITY_NOT_FOUND', 'This activity was not found.');
      return activityRecord(row);
    }, userId);
  }
  latestActivity(userId, language) {
    return this.withClient(async db => activityRecord(await first(db, `SELECT * FROM activities WHERE ${scoped} ORDER BY ${sort} LIMIT 1`, [userId, language])), userId);
  }
  async startRun(userId, language, workflow) {
    const id = randomUUID();
    try {
      await this.withClient(async db => {
        const profile = await first(db, 'SELECT language FROM profiles WHERE user_id = $1 FOR UPDATE', [userId]);
        if (!workflow.startsWith('tool:') && profile?.language !== language) {
          throw new AppError(409, 'PROFILE_CHANGED', 'Your active language changed. Retry the activity in the current language.');
        }
        await db.query(`UPDATE run_steps SET status = 'failed', finished_at = now(), error_code = 'SERVER_RESTARTED'
          WHERE status = 'running' AND run_id IN (SELECT id FROM agent_runs WHERE user_id = $1 AND language = $2 AND status = 'running' AND started_at < now() - interval '15 minutes')`, [userId, language]);
        await db.query(`UPDATE agent_runs SET status = 'failed', finished_at = now(), error_code = 'SERVER_RESTARTED'
          WHERE user_id = $1 AND language = $2 AND status = 'running' AND started_at < now() - interval '15 minutes'`, [userId, language]);
        await db.query("INSERT INTO agent_runs (id, user_id, language, workflow, status, started_at) VALUES ($1,$2,$3,$4,'running',now())", [id, userId, language, workflow]);
      }, userId);
    } catch (error) {
      if (error.code === '23505') throw new AppError(409, 'WORKFLOW_BUSY', 'Another agent workflow is running. Please wait for it to finish.');
      throw error;
    }
    return id;
  }
  async startStep(runId, agent, userId) {
    const id = randomUUID();
    await this.withClient(db => db.query("INSERT INTO run_steps (id, run_id, agent, status, started_at) VALUES ($1,$2,$3,'running',now())",
      [id, runId, agent]), userId);
    return id;
  }
  finishStep(id, output, errorCode, userId) {
    return this.withClient(db => db.query('UPDATE run_steps SET status = $1, finished_at = now(), output = $2, error_code = $3 WHERE id = $4',
      [errorCode ? 'failed' : 'completed', output ? JSON.stringify(output) : null, errorCode || null, id]), userId);
  }
  finishRun(id, errorCode, userId) {
    return this.withClient(db => db.query('UPDATE agent_runs SET status = $1, finished_at = now(), error_code = $2 WHERE id = $3 AND user_id = $4',
      [errorCode ? 'failed' : 'completed', errorCode || null, id, userId]), userId);
  }
  runs(userId, language) {
    return this.withClient(async db => {
      const rows = await all(db, `SELECT * FROM agent_runs WHERE user_id = $1 AND ($2::text IS NULL OR language = $2::text)
        ORDER BY started_at DESC, id DESC LIMIT 20`, [userId, language || null]);
      const steps = rows.length ? await all(db, 'SELECT * FROM run_steps WHERE run_id = ANY($1::uuid[]) ORDER BY started_at, id', [rows.map(row => row.id)]) : [];
      return rows.map(row => ({ id: row.id, language: row.language, workflow: row.workflow, status: row.status, startedAt: timestamp(row.started_at),
        finishedAt: timestamp(row.finished_at), errorCode: row.error_code,
        steps: steps.filter(step => step.run_id === row.id).map(step => ({ agent: step.agent, status: step.status,
          startedAt: timestamp(step.started_at), finishedAt: timestamp(step.finished_at), errorCode: step.error_code })) }));
    }, userId);
  }
  toolHistory(userId, language = null) {
    return this.withClient(async db => (await all(db, `SELECT * FROM tool_history WHERE user_id = $1 AND ($2::text IS NULL OR language = $2)
      ORDER BY ${sort} LIMIT 15`, [userId, language])).map(toolRecord), userId);
  }
  translations(userId, { query, offset, favourites }) {
    return this.withClient(async db => {
      const rows = await all(db, `SELECT * FROM tool_history WHERE user_id = $1 AND tool = ANY($2::text[])
        AND (NOT $3 OR favourite) AND ($4 = '' OR input::text ILIKE $5 OR result::text ILIKE $5)
        ORDER BY ${sort} LIMIT 21 OFFSET $6`, [userId, translationTools, favourites, query, searchPattern(query), offset]);
      return { translations: rows.slice(0, 20).map(toolRecord), nextOffset: rows.length > 20 ? offset + 20 : null };
    }, userId);
  }
  favouriteTranslation(userId, id, favourite) {
    return this.withClient(async db => {
      const row = uuid(id) && await first(db, 'UPDATE tool_history SET favourite = $1 WHERE user_id = $2 AND id = $3 AND tool = ANY($4::text[]) RETURNING id',
        [favourite, userId, id, translationTools]);
      if (!row) throw missing('TRANSLATION_NOT_FOUND', 'This translation was not found.');
    }, userId);
  }
  notifications(userId, offset = 0, language = null) {
    return this.withClient(async db => {
      const owned = `FROM notifications n JOIN activities a ON a.id = n.activity_id AND a.user_id = n.user_id
        WHERE n.user_id = $1 AND ($2::text IS NULL OR a.language = $2)`;
      const rows = await all(db, `SELECT n.* ${owned} ORDER BY n.created_at DESC, n.id DESC LIMIT 21 OFFSET $3`, [userId, language, offset]);
      const { unread } = await first(db, `SELECT count(*)::int AS unread ${owned} AND n.read_at IS NULL`, [userId, language]);
      return { notifications: rows.slice(0, 20).map(row => ({ id: row.id, title: row.title, createdAt: timestamp(row.created_at), readAt: timestamp(row.read_at) })),
        unread, nextOffset: rows.length > 20 ? offset + 20 : null };
    }, userId);
  }
  readNotification(userId, id) {
    return this.withClient(async db => {
      const row = uuid(id) && await first(db, 'UPDATE notifications SET read_at = coalesce(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
      if (!row) throw missing('NOTIFICATION_NOT_FOUND', 'This notification was not found.');
    }, userId);
  }
  communication(userId, id) {
    return this.withClient(async db => {
      const row = uuid(id) && await first(db, 'SELECT * FROM communication_sessions WHERE id = $1 AND user_id = $2', [id, userId]);
      if (!row) throw missing('CONVERSATION_NOT_FOUND', 'This conversation translation session was not found.');
      const turns = await all(db, `SELECT speaker, source_language AS "sourceLanguage", target_language AS "targetLanguage", transcript, translation, explanation
        FROM communication_turns WHERE session_id = $1 AND user_id = $2 ORDER BY ${sort} LIMIT 20`, [id, userId]);
      return { id, languageA: row.language_a, languageB: row.language_b, turns: turns.reverse() };
    }, userId);
  }
  search(userId, query) {
    return this.withClient(async db => {
      const pattern = searchPattern(query);
      const words = await all(db, 'SELECT id, language, term, translation FROM vocabulary WHERE user_id = $1 AND (term ILIKE $2 OR translation ILIKE $2) LIMIT 15', [userId, pattern]);
      const lessons = await all(db, `SELECT id, language, kind, content FROM activities WHERE user_id = $1 AND content::text ILIKE $2 ORDER BY ${sort} LIMIT 15`, [userId, pattern]);
      return [...words.map(row => ({ type: 'word', id: row.id, title: row.term, description: `${row.language} · ${row.translation}`, route: 'vocabulary', language: row.language })),
        ...lessons.map(row => ({ type: 'lesson', id: row.id, title: row.content.title, description: `${row.language} · ${row.kind}`, route: 'practice', language: row.language }))];
    }, userId);
  }
  saveLearning(input) {
    return this.withClient(async db => {
      const writes = learningWrites(input);
      let step = writes.next();
      while (!step.done) {
        const [sql, values, mustChange] = step.value;
        let idx = 0;
        const { rowCount } = await db.query(sql.replace(/\?/g, () => `$${++idx}`), values);
        if (mustChange && !rowCount) throw new AppError(409, 'LEARNING_CHANGED', 'This activity or review has already been updated.');
        step = writes.next();
      }
      return step.value;
    }, input.userId);
  }
}
