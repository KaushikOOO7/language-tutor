import { decode, timestamp } from '../guide-store.mjs';

const dayMs = 86400000;
const dayKey = date => new Date(date).toISOString().slice(0, 10);
const minutes = seconds => Math.round(seconds / 60);
const average = values => values.length ? Math.round(values.reduce((total, value) => total + value, 0) / values.length) : null;
const details = {
  grammar: { label: 'Grammar accuracy', focus: 'Grammar patterns from my recent mistakes', kind: 'grammar', evidence: 'Scored grammar questions' },
  speaking: { label: 'Pronunciation', focus: 'Read-aloud pronunciation practice', kind: 'speaking', evidence: 'Measured by Azure Speech' },
  listening: { label: 'Listening comprehension', focus: 'Listening comprehension in everyday situations', kind: 'listening', evidence: 'Scored listening questions' },
  writing: { label: 'Writing feedback', focus: 'Writing practice using my recent feedback', kind: 'writing', evidence: 'Informal AI estimates' },
};

const validScore = value => Number.isFinite(value) && value >= 0 && value <= 100;
function objectiveScores(result) {
  const answers = result?.objectiveResults;
  return Array.isArray(answers) && answers.every(item => typeof item?.correct === 'boolean')
    ? answers.map(item => item.correct ? 100 : 0) : [];
}

export function attemptScore(kind, result) {
  if (kind === 'vocabulary') return null;
  if (kind === 'speaking') {
    const evidence = result?.speechEvidence;
    const value = evidence?.pronunciation?.pronunciation;
    return evidence?.source === 'azure-pronunciation-assessment' && validScore(value)
      ? { source: 'azure-pronunciation', value } : null;
  }
  const objective = objectiveScores(result);
  return objective.length ? { source: 'objective', value: average(objective) } : null;
}

function skillScores(row) {
  const result = decode(row.result, {});
  const objective = objectiveScores(result);
  if (objective.length && (row.skill === 'grammar' || row.kind === 'listening')) {
    return [row.skill === 'grammar' ? 'grammar' : 'listening', objective];
  }
  const score = attemptScore(row.kind, result);
  if (score?.source === 'azure-pronunciation') return ['speaking', [score.value]];
  const writingEstimate = result?.assessment?.score;
  if (row.kind === 'writing' && !score && validScore(writingEstimate)) return ['writing', [writingEstimate]];
  return [];
}

export function summarizeActivity(activity, today = Date.now()) {
  const date = new Date(today);
  const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const comparisonStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1);
  const comparisonEnd = Math.min(monthStart, comparisonStart + date.getUTCDate() * dayMs);
  const midnight = Date.parse(dayKey(today));
  const dates = new Map(activity.map(row => [String(row.day).slice(0, 10), {
    attempts: Number(row.attempts), seconds: Number(row.seconds),
  }]));
  const totals = (from, through) => {
    let sessions = 0, seconds = 0;
    for (const [day, entry] of dates) {
      const time = Date.parse(day);
      if (time < from || time >= through) continue;
      sessions += entry.attempts;
      seconds += entry.seconds;
    }
    return { sessions, seconds, minutes: minutes(seconds) };
  };
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = dayKey(midnight - (6 - i) * dayMs);
    const { seconds = 0, attempts = 0 } = dates.get(day) || {};
    return { date: day, seconds, minutes: minutes(seconds), attempts };
  });
  const calendar = Array.from({ length: 28 }, (_, i) => {
    const day = dayKey(midnight - (27 - i) * dayMs);
    return { date: day, active: dates.has(day) };
  });
  let streak = 0;
  let cursor = dates.has(dayKey(midnight)) ? midnight : midnight - dayMs;
  while (dates.has(dayKey(cursor))) { streak++; cursor -= dayMs; }
  return {
    ...totals(-Infinity, midnight + dayMs), streak, week, calendar,
    today: totals(midnight, midnight + dayMs),
    weekly: totals(midnight - 6 * dayMs, midnight + dayMs),
    month: { current: totals(monthStart, midnight + dayMs), previous: totals(comparisonStart, comparisonEnd),
      currentFrom: dayKey(monthStart), currentTo: dayKey(midnight), previousFrom: dayKey(comparisonStart), previousTo: dayKey(comparisonEnd - dayMs) },
  };
}

export function summarizeLearning({ activity, evidence, words, lessons, dueWords, grammarChecks, upcoming, profile, today = Date.now() }) {
  const summary = summarizeActivity(activity, today);
  const monthStart = Date.parse(summary.month.currentFrom);
  const comparisonStart = Date.parse(summary.month.previousFrom);
  const comparisonEnd = Date.parse(summary.month.previousTo) + dayMs;
  const tomorrow = Date.parse(summary.month.currentTo) + dayMs;
  const current = Object.fromEntries(Object.keys(details).map(key => [key, { samples: 0, scores: [] }]));
  const previous = structuredClone(current);
  for (const row of evidence) {
    const [skill, values] = skillScores(row);
    const scores = values?.filter(validScore);
    if (!scores?.length) continue;
    const time = Date.parse(timestamp(row.created_at));
    const bucket = time >= monthStart && time < tomorrow ? current[skill]
      : time >= comparisonStart && time < comparisonEnd ? previous[skill] : null;
    if (!bucket) continue;
    bucket.scores.push(...scores);
    bucket.samples++;
  }
  const skills = Object.entries(details).map(([id, detail]) => ({
    id, ...detail, score: average(current[id].scores), previousScore: average(previous[id].scores), sessions: current[id].samples,
  }));
  const weak = skills.filter(skill => skill.id !== 'writing' && skill.sessions >= 2 && skill.score < 80).sort((a, b) => a.score - b.score)[0];
  const newest = upcoming && decode(upcoming.content, {}).title;
  const recommendation = weak ? { title: `Practise ${weak.label.toLowerCase()}`, reason: `Your average was ${weak.score}% across ${weak.sessions} measured practice sessions this month.`, kind: weak.kind, focus: weak.focus }
    : dueWords ? { title: 'Review your saved words', reason: `${dueWords} ${dueWords === 1 ? 'word is' : 'words are'} due for spaced repetition.`, kind: 'vocabulary' }
    : newest ? { title: newest, reason: 'Continue your most recent unfinished lesson.', activityId: upcoming.id }
    : { title: 'Start a lesson for your goal', reason: `Practise ${profile.language} at ${profile.level} using your goal: ${profile.goal}`, kind: 'lesson', focus: profile.goal };
  return {
    ...summary,
    lessons: Number(lessons), wordsThisMonth: Number(words), grammarChecks: Number(grammarChecks), skills, recommendation,
    weakArea: weak ? weak.id : null,
  };
}
