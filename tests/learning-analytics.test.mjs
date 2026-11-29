import test from 'node:test';
import assert from 'node:assert/strict';
import { attemptScore, summarizeActivity, summarizeLearning } from '../server/learning/analytics.mjs';
import { renderShell } from '../public/views.js';
import { sample } from '../public/demo.js';

const today = Date.parse('2026-03-01T00:00:00Z');
const profile = { language: 'Spanish', level: 'A2', dailyMinutes: 20, goal: 'Travel.' };
const assessment = {
  score: 75, estimatedLevel: 'A2', feedback: 'Practise word order in your next sentence.',
  strengths: ['Useful vocabulary'], topics: [{ topic: 'Word order', mastery: 60 }],
};
const transcript = { source: 'openai-compatible', transcript: 'Quiero un café.', pronunciation: null };

function attempt(kind, result) {
  return { kind, result, scoreEvidence: attemptScore(kind, result), createdAt: new Date(today).toISOString() };
}

function learningPage(route, { attempts = [], activity = [], result, evidence = [] } = {}) {
  const analytics = summarizeLearning({ activity, evidence, words: 0, lessons: 0, dueWords: 0, grammarChecks: 0, profile, today });
  return renderShell({ route, demo: false, status: { ai: { configured: true }, agents: [] }, practiceKind: 'speaking', result,
    data: { user: { name: 'Learner' }, profile, analytics, attempts, vocabulary: [],
      stats: { sessions: analytics.sessions, streak: analytics.streak, totalWords: 0, totalReviews: 0 } } });
}

test('recall, transcription and unscored activities provide qualitative feedback without a score or level estimate', () => {
  for (const [kind, result, label] of [
    ['vocabulary', { assessment }, 'Self-reported recall'],
    ['speaking', { assessment, speechEvidence: transcript }, 'Transcription feedback'],
    ['conversation', { assessment }, 'Informal AI feedback'],
  ]) {
    const saved = attempt(kind, result);
    assert.equal(saved.scoreEvidence, null);
    const progress = learningPage('progress', { attempts: [saved] });
    assert.ok(progress.includes(label));
    assert.match(progress, /Practise word order in your next sentence/);
    assert.doesNotMatch(progress, /\/100|60%|CEFR estimate|Level estimate/);
  }
  const practice = learningPage('practice', { result: { outputs: { assessment }, speechEvidence: transcript, scoreEvidence: null } });
  assert.match(practice, /Transcription feedback/);
  assert.match(practice, /Quiero un café/);
  assert.doesNotMatch(practice, /scores-grid|Objective questions|Estimated level/);
});

test('missing and malformed assessment evidence stays null and writing estimates retain their separate label', () => {
  assert.equal(attemptScore('quiz', null), null);
  assert.equal(attemptScore('quiz', { objectiveResults: [], assessment }), null);
  assert.equal(attemptScore('quiz', { objectiveResults: [{ correct: false }, { correct: 'false' }], assessment }), null);
  assert.equal(attemptScore('speaking', { speechEvidence: { ...transcript, pronunciation: { pronunciation: 0 } } }), null);
  assert.equal(attemptScore('speaking', { speechEvidence: { source: 'azure-pronunciation-assessment', pronunciation: { pronunciation: -1 } } }), null);
  const progress = learningPage('progress', { attempts: [attempt('quiz', {})] });
  assert.match(progress, /Feedback and measured results will appear here/);
  assert.match(progress, /Needs practice evidence/);
  assert.doesNotMatch(progress, /0\/100|value="0" aria-label="Pronunciation"/);

  const writing = attempt('writing', { assessment });
  assert.equal(writing.scoreEvidence, null);
  const writingProgress = learningPage('progress', { attempts: [writing], evidence: [
    { kind: writing.kind, result: writing.result, created_at: writing.createdAt },
  ] });
  assert.match(writingProgress, /75%.*Informal AI estimates/);
  assert.doesNotMatch(writingProgress, /75\/100|CEFR estimate/);
});

test('objective questions and measured pronunciation display genuine zero scores with their source', () => {
  const objective = attempt('quiz', { assessment, objectiveResults: [{ correct: false }] });
  const measured = attempt('speaking', { assessment, speechEvidence: {
    ...transcript, source: 'azure-pronunciation-assessment', pronunciation: { pronunciation: 0, accuracy: 0, fluency: 0, completeness: 0 },
  } });
  assert.deepEqual(objective.scoreEvidence, { source: 'objective', value: 0 });
  assert.deepEqual(measured.scoreEvidence, { source: 'azure-pronunciation', value: 0 });
  assert.match(learningPage('progress', { attempts: [objective] }), /0\/100 · Objective questions/);
  assert.match(learningPage('progress', { attempts: [measured] }), /0\/100 · Pronunciation measured by Azure Speech/);
  const practice = learningPage('practice', { result: { outputs: { assessment }, speechEvidence: measured.result.speechEvidence, scoreEvidence: measured.scoreEvidence } });
  assert.match(practice, /0<span> \/ 100 · Pronunciation measured by Azure Speech/);
  assert.match(practice, /<strong>0<\/strong><span>Accuracy/);
});

test('UTC midnight rolls the week, day and month forward with exact seconds summed from the daily rows', () => {
  const activity = [
    { day: '2026-02-22', attempts: 1, seconds: 20 },
    { day: '2026-02-28', attempts: '1', seconds: '29' },
    { day: '2026-03-01', attempts: '1', seconds: '29' },
    { day: '2026-03-02', attempts: 1, seconds: 59 },
  ];
  const before = summarizeActivity(activity, today - 1);
  assert.equal(before.today.seconds, 29);
  assert.equal(before.week[0].date, '2026-02-22');
  assert.equal(before.weekly.seconds, 49);
  assert.equal(before.month.current.seconds, 49);

  const after = summarizeActivity(activity, today);
  assert.equal(after.week[0].date, '2026-02-23');
  assert.equal(after.week.at(-1).date, '2026-03-01');
  assert.equal(after.today.seconds, 29);
  assert.equal(after.weekly.seconds, 58);
  assert.equal(after.week.reduce((total, day) => total + day.seconds, 0), after.weekly.seconds);
  assert.equal(after.month.current.seconds, 29);
  assert.equal(after.streak, 2);

  const rendered = learningPage('dashboard', { activity });
  assert.match(rendered, /58 s of language practice/);
  assert.match(rendered, /2026-02-28: 29 s, 2026-03-01: 29 s/);
  assert.match(rendered, /29 s<span> \/ 20 min/);
  assert.match(rendered, /estimated from time spent with this tab visible/);
  assert.doesNotMatch(rendered, /No practice recorded|Duration unavailable/);
  assert.match(learningPage('progress', { activity }), /<strong>58 s<\/strong>/);
});

test('the dashboard distinguishes untimed practice, no recorded practice and guest preview', () => {
  const activity = [{ day: '2026-03-01', attempts: 1, seconds: 0 }];
  assert.match(learningPage('dashboard', { activity }), /Practice recorded\. Duration unavailable/);
  assert.match(learningPage('dashboard', { activity }), /You practised today/);
  assert.doesNotMatch(learningPage('progress', { activity }), /No practice recorded/);
  assert.match(learningPage('dashboard'), /No practice recorded this week yet/);

  const preview = renderShell({ route: 'dashboard', demo: true, data: sample, status: { ai: { configured: false }, agents: [] } });
  assert.match(preview, /Product preview/);
  assert.match(preview, /1 h 34 min of language practice/);
});
