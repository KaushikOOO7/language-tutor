import { randomUUID } from 'node:crypto';
import { languageMap } from '../../public/languages.js';

const now = () => new Date().toISOString();

export function languageProfileValues(userId, profile) {
  const preferences = { dialect: profile.dialect || '', accent: profile.accent || languageMap[profile.language]?.locale || '',
    teachingStyle: profile.teachingStyle || 'supportive', trainingFocus: profile.trainingFocus || 'general' };
  return [userId, profile.language, profile.nativeLanguage, profile.level, profile.goal, profile.dailyMinutes, JSON.stringify(preferences)];
}

export function* learningWrites({ userId, language, outputs, kind, input, score, durationSeconds = 0, activityId, activity, review, runId, toolRecord, enrollProfile, communication }) {
  if (enrollProfile) {
    yield ['INSERT INTO language_profiles (user_id, language, native_language, level, goal, daily_minutes, preferences, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, language) DO NOTHING',
      [...languageProfileValues(userId, enrollProfile), now()]];
  }
  if (communication) {
    yield ['INSERT INTO communication_sessions VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING', [communication.id, userId, communication.languageA, communication.languageB, now()]];
    const turn = communication.turn;
    yield ['INSERT INTO communication_turns VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [randomUUID(), communication.id, userId, turn.speaker, turn.sourceLanguage, turn.targetLanguage, turn.transcript, turn.translation, turn.explanation, now()]];
  }
  for (const [agent, result] of Object.entries(outputs)) {
    if (result.memory) yield ['INSERT INTO agent_memories VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, language, agent) DO UPDATE SET memory = excluded.memory, updated_at = excluded.updated_at', [userId, language, agent, JSON.stringify(result.memory), now()]];
  }
  if (outputs.learningPath) yield ['INSERT INTO learning_plans VALUES (?, ?, ?, ?, ?)', [randomUUID(), userId, language, JSON.stringify(outputs.learningPath), now()]];
  if (outputs.progress) yield ['INSERT INTO learner_insights VALUES (?, ?, ?, ?) ON CONFLICT(user_id, language) DO UPDATE SET insights = excluded.insights, updated_at = excluded.updated_at', [userId, language, JSON.stringify(outputs.progress), now()]];
  for (const word of outputs.vocabulary?.words || []) {
    yield [`INSERT INTO vocabulary (id, user_id, language, term, normalized_term, translation, example, tags, due_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, language, normalized_term)
      DO UPDATE SET translation = excluded.translation, example = excluded.example, tags = excluded.tags`, [randomUUID(), userId, language, word.term, word.term.normalize('NFKC').toLocaleLowerCase(), word.translation, word.example, JSON.stringify(word.tags), now(), now()]];
  }
  let savedActivity;
  if (activity) {
    const id = randomUUID(), createdAt = now();
    yield ['INSERT INTO activities VALUES (?, ?, ?, ?, ?, ?, NULL)', [id, userId, language, activity.kind, JSON.stringify(activity), createdAt]];
    savedActivity = { id, kind: activity.kind, content: activity, createdAt, completedAt: null };
  }
  let toolRecordId;
  if (toolRecord) {
    if (savedActivity) toolRecord.result.practiceActivityId = savedActivity.id;
    toolRecordId = randomUUID();
    yield ['INSERT INTO tool_history (id, user_id, language, tool, input, result, run_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [toolRecordId, userId, language, toolRecord.tool, JSON.stringify(toolRecord.input), JSON.stringify(toolRecord.result), runId, now()]];
  }
  if (kind) {
    const id = randomUUID();
    const result = { ...outputs };
    if (input.speechEvidence) result.speechEvidence = input.speechEvidence;
    if (input.objectiveResults) result.objectiveResults = input.objectiveResults;
    yield ['INSERT INTO attempts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, userId, language, kind, activityId || null, JSON.stringify(input), JSON.stringify(result), score === undefined && kind !== 'speaking' ? outputs.assessment?.score ?? null : score ?? null, durationSeconds, now()]];
  }
  if (kind === 'conversation') {
    for (const [role, content] of [['user', input.message], ['assistant', outputs.tutor.reply]]) {
      const sections = role === 'assistant' && outputs.tutor.sections ? { ...outputs.tutor.sections, practice: outputs.tutor.nextPrompt } : null;
      yield ['INSERT INTO messages (id, user_id, language, role, content, created_at, tutor_sections) VALUES (?, ?, ?, ?, ?, ?, ?)', [randomUUID(), userId, language, role, content, now(), sections ? JSON.stringify(sections) : null]];
    }
  }
  if (activityId) {
    yield ['UPDATE activities SET completed_at = ? WHERE id = ? AND user_id = ? AND language = ? AND completed_at IS NULL', [now(), activityId, userId, language], true];
    if (kind === 'lesson') yield ['INSERT INTO notifications (id, user_id, activity_id, title, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, activity_id) DO NOTHING', [randomUUID(), userId, activityId, `Lesson completed: ${input.activity.title}`, now()]];
  }
  if (review) {
    yield ['UPDATE vocabulary SET ease = ?, repetitions = ?, interval_days = ?, due_at = ? WHERE id = ? AND user_id = ? AND language = ? AND due_at <= ?', [review.ease, review.repetitions, review.intervalDays, review.dueAt, review.wordId, userId, language, now()], true];
    yield ['INSERT INTO reviews VALUES (?, ?, ?, ?, ?, ?)', [randomUUID(), review.wordId, userId, review.rating, review.intervalDays, now()]];
  }
  yield ["UPDATE agent_runs SET status = 'completed', finished_at = ?, error_code = NULL WHERE id = ? AND user_id = ?", [now(), runId, userId]];
  return { savedActivity, toolRecordId };
}
