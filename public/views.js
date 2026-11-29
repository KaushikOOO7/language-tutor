
import { icon } from './icons.js';
import { routes } from './catalog.js';
import { escapeHTML } from './html.js';
import { toolsHome, toolWorkspace, profilePage, quickTools, learningCollection } from './eco-views.js';

export { escapeHTML };
const e = escapeHTML;
export { routes };
const kindIcons = { lesson: 'book', quiz: 'target', reading: 'book', writing: 'pen', listening: 'headphones', speaking: 'mic', conversation: 'chat', vocabulary: 'cards', grammar: 'pen' };
const cap = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const button = (label, action, cls = 'btn', data = '', disabled = false) => `<button type="button" class="${cls}" data-action="${action}" ${data} ${disabled ? 'disabled' : ''}>${label}</button>`;
const empty = (symbol, title, description, action = '') => `<div class="empty">${icon(symbol)}<h3>${e(title)}</h3><p>${e(description)}</p>${action}</div>`;
const latest = (state, agent) => (state.result?.language === state.data.profile.language ? state.result?.outputs?.[agent] : null) || state.data.attempts?.find(item => item.result?.[agent])?.result[agent];
const heading = (title, description, action = '') => `<div class="page-heading"><div><h1>${e(title)}</h1><p>${e(description)}</p></div>${action}</div>`;
const practiceTiming = 'Practice time is estimated from time spent with this tab visible. Speaking time uses the recording length. Days and streaks use UTC.';
const dateLabel = (date, options) => new Date(date).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });

function duration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remainder = seconds % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`, remainder && `${remainder} s`].filter(Boolean).join(' ') || '0 s';
}

function weeklyPractice({ seconds, sessions }) {
  if (seconds > 0) return `${duration(seconds)} of language practice`;
  return sessions ? 'Practice recorded. Duration unavailable.' : 'No practice recorded this week yet.';
}

const recordedDuration = ({ seconds, sessions }) => !seconds && sessions ? 'Duration unavailable' : duration(seconds);

function weekChart(week) {
  const scale = Math.max(60, ...week.map(day => day.seconds));
  const days = week.map(day => ({ ...day, label: day.attempts && !day.seconds ? 'Practice recorded, duration unavailable' : duration(day.seconds) }));
  return `<div class="weekly-chart" role="img" aria-label="${e(days.map(day => `${day.date}: ${day.label}`).join(', '))}">${days.map(day => {
    const height = day.seconds ? Math.max(2, day.seconds / scale * 72) : 0;
    const weekday = dateLabel(day.date, { weekday: 'narrow' });
    return `<div class="day-bar"><div class="bar" style="--bar:${height}px" title="${e(day.label)}"></div><span>${weekday}</span></div>`;
  }).join('')}</div>`;
}

function dashboardStatus({ dashboardError, signedIn }) {
  return `<main class="dashboard-state" aria-busy="${!dashboardError}">
    <section class="card dashboard-state-card">
      <span class="brand-mark" aria-hidden="true">l.</span>
      <h1>${dashboardError ? 'Couldn’t load your learning space' : 'Loading your learning space'}</h1>
      ${dashboardError ? `<p role="alert">${e(dashboardError)}</p><div class="row-actions">
        ${button('Try again', 'retry-dashboard')}
        ${signedIn ? button('Sign out', 'logout', 'btn btn-ghost') : ''}
      </div>` : '<p role="status"><span class="spinner" aria-hidden="true"></span>Getting your dashboard ready…</p>'}
    </section>
  </main>`;
}

export function renderShell(state) {
  const { data, status, demo, busy } = state;
  if (!data) return dashboardStatus(state);
  const name = data.user.name.split(' ')[0];
  const groups = [
    ['Learning', ['dashboard', 'practice', 'conversation', 'path', 'vocabulary', 'progress']],
    ['Language tools', ['translate', 'speaking', 'grammar', 'writing', 'listening', 'dictionary', 'documents', 'tools']],
    ['Workspace', ['agents', 'profile']],
  ];
  const nav = groups.map(([group, ids]) => `<div class="nav-group"><p class="nav-label">${group}</p>${ids.map(id => {
    const [symbol, label] = routes[id];
    const current = state.route === id;
    const due = id === 'vocabulary' && data.stats.dueWords;
    const destination = id === 'tools' ? 'data-action="all-tools"' : `data-route="${id}"`;
    return `<button type="button" class="nav-item ${current ? 'active' : ''}" ${destination} ${current ? 'aria-current="page"' : ''} ${busy ? 'disabled' : ''}>${icon(symbol)}${label}${due ? `<span class="badge" aria-label="${due} words due">${due}</span>` : ''}</button>`;
  }).join('')}</div>`).join('');
  const body = {
    dashboard, conversation, practice:s => practice(s) + learningCollection(s), vocabulary, path, progress, agents:team,
    tools:toolsHome, profile:profilePage, translate:toolWorkspace, speaking:toolWorkspace, grammar:toolWorkspace, writing:toolWorkspace, listening:toolWorkspace, dictionary:toolWorkspace, documents:toolWorkspace,
  }[state.route](state);
  return `<div class="shell">
    <aside id="sidebar" class="sidebar ${state.mobileOpen ? 'open' : ''}" aria-label="Navigation" ${state.mobileOpen ? 'role="dialog" aria-modal="true"' : ''}>
      <button type="button" class="icon-button mobile-sidebar-close" data-action="menu" aria-label="Close navigation">${icon('close')}</button>
      <a class="brand" href="#dashboard" data-route="dashboard" aria-label="Lingua home"><span class="brand-mark">l.</span><span class="brand-name">lingua<span>.</span></span></a>
      <nav class="navigation main-navigation" aria-label="Main navigation">${nav}</nav>
      <div class="sidebar-bottom">
      <button type="button" class="profile-button" data-action="${demo ? 'sign-in' : 'settings'}" ${busy ? 'disabled' : ''}><span class="avatar" aria-hidden="true">${demo ? icon('login') : e(name[0]?.toUpperCase() || 'L')}</span><span><strong>${demo ? 'Sign in' : e(name)}</strong><span class="small">${demo ? 'Continue your learning' : `${e(data.profile.language)} · ${e(data.profile.level)} learner`}</span></span>${icon(demo ? 'arrow' : 'settings')}</button></div>
    </aside>
    ${state.mobileOpen ? '<div class="nav-scrim" data-action="menu" aria-hidden="true"></div>' : ''}
    <div class="main" ${state.mobileOpen ? 'inert' : ''}>
    <a class="skip-link" href="#main-content" data-action="skip-content">Skip to content</a>
    <header class="topbar"><button type="button" class="icon-button mobile-menu" data-action="menu" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="${Boolean(state.mobileOpen)}">${icon('menu')}</button><button type="button" class="universal-search-button" data-action="search" aria-label="Search tools, words, and lessons">${icon('search')}<span>Search tools, words, and lessons</span><kbd aria-hidden="true">Ctrl K</kbd></button><div class="topbar-actions"><button type="button" class="language-switch" data-action="${demo ? 'auth' : 'language-picker'}" aria-label="${demo ? 'Choose a learning language after creating an account' : `Learning language: ${e(data.profile.language)}, ${e(data.profile.level)}`}" ${busy ? 'disabled' : ''}><span class="language-dot" aria-hidden="true">${e(data.profile.language.slice(0, 2).toUpperCase())}</span><span class="language-name">${e(data.profile.language)}</span><span class="language-level muted">${e(data.profile.level)}</span>${icon('down')}</button><button type="button" class="icon-button theme-button" data-action="toggle-theme" aria-label="${state.theme === 'dark' ? 'Use light theme' : 'Use dark theme'}">${icon(state.theme === 'dark' ? 'sun' : 'moon')}</button>${demo ? button('Start learning', 'auth', 'btn topbar-auth') : `${button(`${icon('bell')}${data.notifications?.unread ? `<span class="notification-count" aria-hidden="true">${Math.min(99, data.notifications.unread)}</span>` : ''}`, 'notifications', 'icon-button notification-button', `aria-label="Notifications${data.notifications?.unread ? `, ${data.notifications.unread} unread` : ''}"`)}${button(icon('settings'), 'settings', 'icon-button', 'aria-label="Learning preferences"', busy)}`}</div></header>
    <main class="content" id="main-content" tabindex="-1" data-page="${state.route}" aria-busy="${busy}">${demo ? '<div class="demo-banner">Product preview · Learning statistics and conversations are sample data. Language tools need configured services.</div>' : ''}${state.error ? `<div class="alert alert-error" role="alert"><span>${e(state.error)}</span>${button('Dismiss', 'dismiss-error', 'btn btn-ghost')}</div>` : ''}${!demo && !status.ai?.configured ? `<div class="alert"><span>Your account is ready. Live agents need an AI provider configured on the server.</span>${button('View setup', 'setup', 'btn btn-ghost')}</div>` : ''}${body}
      ${demo ? `<div class="preview-notice"><p>Exploring the product? This is sample learning data. No AI agents are running in this preview.</p>${button('Create your learning space →', 'auth')}</div>` : ''}
      <footer class="footer"><span>LINGUA · LANGUAGE TUTOR BOT</span><span class="status-dot ${status.ai?.configured ? 'ready' : ''}">${status.ai?.configured ? 'Live AI configured' : 'Live AI requires configuration'}</span></footer>
    </main></div></div>${busy ? `<div class="busy-banner" role="status"><span class="spinner" aria-hidden="true"></span><span id="busy-text">Starting the agent workflow…</span></div>` : ''}`;
}

function dashboard(state) {
  const { data, busy } = state; const { stats, profile } = data;
  const name = data.user.name.split(' ')[0];
  const week = data.analytics?.week ?? stats.week;
  const today = data.analytics?.today ?? { seconds: week.at(-1).seconds };
  const weekly = data.analytics?.weekly ?? { seconds: stats.weeklySeconds };
  const goalPercent = Math.min(100, Math.floor(today.seconds / (profile.dailyMinutes * 60) * 100));
  const goalMessage = goalPercent === 100 ? 'Your daily goal is complete.' : today.seconds ? 'Your practice time counts toward today’s goal.'
    : today.sessions ? 'You practised today. Duration unavailable.' : 'Complete a learning activity to start today’s goal.';
  const recommendation = data.analytics?.recommendation || data.insights?.recommendation;
  const words = data.vocabulary.slice(0, 3);
  return `${heading(`${stats.sessions ? 'Welcome back' : 'Welcome'}, ${name}`, `${profile.language} · Level ${profile.level} · ${profile.dailyMinutes} min daily goal`, `<span class="date-label">${icon('clock')}${dateLabel(week.at(-1).date, { weekday: 'short', month: 'short', day: 'numeric' })}</span>`)}
    <div class="dashboard-grid"><div class="dashboard-left">
      <section class="hero"><div class="hero-content"><div class="eyebrow">${icon('spark')}AI Tutor</div><h2>A little practice.<br>A world of possibility.</h2><p>Practice real conversations in ${e(profile.language)}, with feedback at your level.</p>${button(`Start a conversation ${icon('arrow')}`, 'start-conversation', 'btn btn-lime', '', busy)}</div><div class="hero-art" aria-hidden="true"><div class="orbit"></div><div class="orbit two"></div><div class="speech-bubble">¡Hola!</div><div class="speech-bubble second">Hello!</div><div class="art-spark">${icon('spark')}</div><div class="art-dot"></div></div></section>
      <div class="stats-row"><div class="stat"><span class="stat-icon">${icon('flame')}</span><div><strong>${stats.streak}<span>days</span></strong><p>Practice streak</p></div></div><div class="stat"><span class="stat-icon">${icon('clock')}</span><div><strong>${duration(weekly.seconds)}</strong><p>Practice this week</p></div></div><div class="stat"><span class="stat-icon">${icon('cards')}</span><div><strong>${stats.totalWords}<span>words</span></strong><p>Your vocabulary</p></div></div></div>
      <div class="section-top"><h2>Quick tools</h2></div>${quickTools(state)}
      <div class="section-top"><h2>Practice next</h2>${button(`Explore practice ${icon('arrow')}`, 'practice', 'btn btn-ghost')}</div>
      <div class="practice-grid"><section class="practice-card"><div class="tile-icon">${icon('headphones')}</div><div class="tile-label">LISTENING PRACTICE</div><h3>${state.demo ? 'A little slice of everyday life' : 'Train your ear, find your rhythm'}</h3><p>${e(profile.level)} · Adapted to your learning goals</p>${button(icon('arrow'), 'generate', 'tile-arrow', 'data-kind="listening" aria-label="Generate a listening activity"', busy)}</section><section class="practice-card speaking"><div class="tile-icon">${icon('mic')}</div><div class="tile-label">SPEAKING PRACTICE</div><h3>Say it with a little more confidence</h3><p>Record your voice · Get useful feedback</p>${button(icon('arrow'), 'generate', 'tile-arrow', 'data-kind="speaking" aria-label="Generate a speaking activity"', busy)}</section></div>
      <div class="section-top"><h2>Words worth remembering</h2>${button(`${stats.dueWords ? `${stats.dueWords} due for review` : 'Your vocabulary'} ${icon('arrow')}`, 'vocabulary', 'btn btn-ghost')}</div>
      <section class="card words-preview">${words.length ? words.map(word => `<div class="word-row"><div><strong>${e(word.term)}</strong><p><span>${e(word.translation)}</span></p></div><span class="word-tag">${e(word.tags[0] || profile.language)}</span></div>`).join('') : `<p class="muted small">Useful words from your conversations and lessons will appear here, with a review schedule.</p>`}</section>
    </div><aside class="dashboard-right"><section class="card goal-card"><div class="card-header"><h3>Your daily moment</h3>${icon('target')}</div><div class="goal-meta"><strong>${duration(today.seconds)}<span> / ${profile.dailyMinutes} min</span></strong><span>${goalPercent}%</span></div><div class="meter" role="progressbar" aria-label="Daily practice goal" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${goalPercent}" style="--value:${goalPercent}%"><span></span></div><p>${goalMessage}</p></section>
      <section class="card"><div class="card-header"><h3>This week</h3><span class="muted small">7 days</span></div>${weekChart(week)}<div class="week-total">${icon('leaf')}${weeklyPractice(weekly)}</div><p class="small muted">${stats.sessions} total learning ${stats.sessions === 1 ? 'interaction' : 'interactions'}</p>${state.demo ? '' : `<p class="small muted">${practiceTiming}</p>`}</section>
      <section class="card next-card"><div class="eyebrow">${icon('spark')}YOUR TEAM’S NEXT STEP</div><h3>${e(recommendation?.title || 'Let’s get to know your goals')}</h3><p>${e(recommendation?.reason || 'Create your learning plan so your agents can recommend useful activities.')}</p>${button(`Take the next step ${icon('arrow')}`, recommendation ? 'recommended' : 'build-plan', 'btn btn-light', '', busy)}</section>${learningEvidence(data.analytics)}
    </aside></div>
    <div class="agents-strip"><div class="agents-strip-left"><div class="agent-avatars">${['T', 'S', 'G', 'V', 'L', 'A', 'P', 'C'].map(letter => `<span class="agent-avatar">${letter}</span>`).join('')}</div><p><strong>One learner. A whole team.</strong> ${state.status.agents?.length || 14} specialized agents share your language context.</p></div>${button('Meet your AI team →', 'team', 'btn btn-ghost')}</div>`;
}

function grammarFeedback(grammar, state) {
  return `<section class="card feedback-card"><div class="card-header"><h3>Patterns to practice</h3>${icon('pen')}</div>${grammar ? `<p>${e(grammar.explanation)}</p>${grammar.corrections.map(item => `<div class="correction"><del>${e(item.original)}</del><strong>${e(item.corrected)}</strong><p>${e(item.explanation)}</p>${button('Practice this pattern →', 'generate', 'btn btn-ghost', `data-kind="quiz" data-focus="${e(item.topic)}"`, state.busy)}</div>`).join('')}` : `<p>Your Grammar Agent will explain mistakes from your real conversations and responses.</p>`}</section>`;
}
function specialistFeedback(state) {
  const outputs = state.result?.language === state.data.profile.language ? state.result.outputs : {};
  const { writing, pronunciation, culture } = outputs || {};
  return `${writing ? `<details class="card feedback-card specialist-feedback"><summary>A clearer way to write</summary><p class="activity-content" dir="auto">${e(writing.revisedText)}</p><p>${e(writing.explanation)}</p>${writing.changes.length ? `<ul>${writing.changes.map(change => `<li>${e(change)}</li>`).join('')}</ul>` : ''}</details>` : ''}
    ${pronunciation ? `<details class="card feedback-card specialist-feedback"><summary>Practice your pronunciation</summary><p class="small muted">Phonetic guidance · AI estimate</p><p dir="auto">${e(pronunciation.phonetic)}</p><p>${e(pronunciation.guidance)}</p><blockquote dir="auto">${e(pronunciation.practicePhrase)}</blockquote>${pronunciation.cautions.map(note => `<p class="small muted">${e(note)}</p>`).join('')}</details>` : ''}
    ${culture ? `<details class="card feedback-card specialist-feedback"><summary>Meaning and cultural context</summary><p>${e(culture.explanation)}</p>${culture.expressions.map(item => `<blockquote dir="auto"><strong>${e(item.phrase)}</strong><p>${e(item.meaning)}</p><p class="small">${e(item.usage)}</p></blockquote>`).join('')}${culture.notes.map(note => `<p class="small muted">${e(note)}</p>`).join('')}</details>` : ''}`;
}
function conversation(state) {
  const { data, busy } = state;
  const grammar = latest(state, 'grammar'); const assessment = latest(state, 'assessment');
  const messages = data.conversation;
  const sectionLabels = { explanation: 'Explanation', example: 'Example', practice: 'Practice question', feedback: 'Feedback', recommendation: 'Next learning recommendation' };
  return `${heading('AI Tutor', 'Practice a conversation or ask a question in your learning language.')}
  <div class="workspace-grid"><section class="card conversation-card"><div class="chat-header"><span class="tutor-avatar">${icon('spark')}</span><div><h2>Conversation</h2><p>${state.demo ? 'Sample conversation · not live AI' : `${e(data.profile.language)} · ${e(data.profile.level)} · Conversation with shared learner memory`}</p></div></div><div class="chat-messages" id="chat-messages" role="log" aria-label="Tutor conversation" tabindex="0">${messages.length ? messages.map(message => `<div class="message ${message.role === 'user' ? 'user' : ''}">${message.role === 'user' ? `<span class="avatar">${e(data.user.name[0])}</span>` : `<span class="tutor-avatar">${icon('spark')}</span>`}<div class="message-body"><p class="message-author">${message.role === 'user' ? 'You' : 'AI Tutor'}</p><div dir="auto">${e(message.content)}</div>${message.sections ? `<dl class="tutor-sections">${Object.entries(sectionLabels).map(([key, label]) => `<dt>${label}</dt><dd dir="auto">${e(message.sections[key])}</dd>`).join('')}</dl>` : ''}</div></div>`).join('') : empty('chat', 'No Tutor messages yet', 'Send a message to start a conversation in your learning language.')}</div><form id="chat-form" class="chat-form"><textarea id="tutor-message" name="message" dir="auto" rows="2" maxlength="4000" placeholder="Say hello, ask a question, or tell me about your day…" aria-label="Message to your tutor" required ${busy ? 'disabled' : ''}>${e(state.draft || '')}</textarea><button class="btn" type="submit" aria-label="${busy ? 'Waiting for the tutor' : 'Send message'}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner" aria-hidden="true"></span>' : icon('send')}</button></form><div class="chat-tip">Your tutor, grammar, vocabulary, assessment, path, and progress agents coordinate each conversation.</div></section><aside>${grammarFeedback(grammar, state)}<section class="card feedback-card"><div class="card-header"><h3>A useful next step</h3>${icon('path')}</div><p>${e(data.insights?.recommendation?.reason || 'Your next recommendation will be based on this conversation and your learning history.')}</p>${assessment ? `<p class="small" style="margin-top:15px">${e(assessment.feedback)}</p><p class="small muted" style="margin-top:8px">Informal AI feedback</p>` : ''}</section></aside></div>`;
}

function practice(state) {
  const { busy } = state; const activity = state.data.activity;
  const tabs = ['lesson', 'quiz', 'reading', 'writing', 'listening', 'speaking', 'grammar'];
  let body;
  if (activity && (activity.kind === state.practiceKind || (state.practiceKind === 'grammar' && activity.kind === 'quiz'))) body = activityView(state, activity);
  else body = `<section class="card">${empty(kindIcons[state.practiceKind], `Make your next ${state.practiceKind} activity yours.`, 'Your Learning Path and Content Agents use your goals, level, recent mistakes, and saved progress to create this activity.')}<form id="generate-form"><div class="form-field"><label for="activity-focus">What would you like to practice? (optional)</label><input id="activity-focus" name="focus" maxlength="500" placeholder="Travel, everyday conversation, a grammar pattern…"></div><button class="btn" type="submit" ${busy ? 'disabled' : ''}>${icon('spark')}Create my activity</button></form></section>`;
  const result = state.result;
  return `${heading('Learn', 'Choose a skill and generate practice for your current level.', button(`New activity ${icon('spark')}`, 'generate', 'btn btn-light', `data-kind="${e(state.practiceKind)}"`, busy))}<div class="skill-tabs" role="group" aria-label="Practice skills">${tabs.map(kind => `<button class="tab ${state.practiceKind === kind ? 'active' : ''}" data-action="practice-tab" data-kind="${kind}" aria-pressed="${state.practiceKind === kind}" ${busy ? 'disabled' : ''}>${icon(kindIcons[kind])}${cap(kind)}</button>`).join('')}</div><div class="workspace-grid"><div>${body}${result?.outputs?.assessment ? assessmentResult(state) : ''}</div><aside>${grammarFeedback(latest(state, 'grammar'), state)}${specialistFeedback(state)}<section class="card feedback-card"><div class="card-header"><h3>Built around your goals</h3>${icon('target')}</div><p>${e(state.data.profile.goal)}</p><div class="focus-chips"><span>${e(state.data.profile.language)}</span><span>${e(state.data.profile.level)}</span><span>All practice tools available</span></div></section></aside></div>`;
}

function activityView(state, activity) {
  const c = activity.content; const busy = state.busy;
  const completed = state.completedActivityId === activity.id || activity.completedAt;
  const isSpeech = c.kind === 'speaking';
  return `<section class="card"><div class="card-header"><h2>${e(c.title)}</h2><span class="preview-pill">${e(cap(c.kind))}</span></div><p class="activity-instructions">${e(c.instructions)}</p>${c.kind === 'listening' ? button(`${icon('headphones')}Listen with device voice`, 'listen-activity', 'btn btn-light', '', busy) : ''}${isSpeech ? `<div class="reference" dir="auto">${e(c.referenceText)}</div><p class="small muted">Read this passage aloud. Record between 1 and 60 seconds. The recording is sent to the configured speech service and is not saved by this app.</p><div class="record-controls">${button(`${icon(state.recording ? 'stop' : 'mic')}${state.recording ? 'Stop recording' : 'Start recording'}`, 'record', `btn ${state.recording ? 'recording' : ''}`, '', busy || completed)}<span class="record-time" id="record-time">0:00</span>${state.audioBase64 ? button('Analyze my speaking →', 'analyze-speech', 'btn btn-light', '', busy || completed) : ''}</div>${!state.status.speech?.configured ? '<div class="alert">Recording analysis needs a configured speech provider. Azure enables pronunciation assessment; transcription providers enable feedback on spoken language.</div>' : `<p class="small muted">${state.status.speech.pronunciation ? 'Audio pronunciation and fluency measured by Azure Speech.' : 'Transcript feedback only. Pronunciation and acoustic fluency are not measured.'}</p>`}` : `<div class="activity-content" dir="auto">${e(c.text)}</div><form id="activity-form" class="activity-form">${c.questions.map((q, i) => `<div class="question" role="group" aria-labelledby="question-${i}"><h3 id="question-${i}" dir="auto">${i + 1}. ${e(q.prompt)}</h3><div class="question-options">${q.options.map((option, j) => `<label><input type="radio" name="q${i}" value="${j}" required ${state.activityAnswers?.[i] === j ? 'checked' : ''} ${busy || completed ? 'disabled' : ''}><span dir="auto">${e(option)}</span></label>`).join('')}</div></div>`).join('')}${!c.questions.length ? `<p class="activity-instructions">${e(c.writingPrompt)}</p><textarea name="text" class="writing-input" dir="auto" maxlength="6000" placeholder="Write your response here…" aria-label="Your written response" required ${busy || completed ? 'disabled' : ''}>${e(state.writingDraft || '')}</textarea>` : ''}<button class="btn" type="submit" ${busy || completed ? 'disabled' : ''}>${completed ? `${icon('check')}Activity completed` : 'Get my feedback →'}</button></form>`}</section>`;
}
const isScore = value => Number.isFinite(value) && value >= 0 && value <= 100;
function measurementLabel(evidence) {
  if (!isScore(evidence?.value)) return null;
  if (evidence.source === 'objective') return 'Objective questions';
  if (evidence.source === 'azure-pronunciation') return 'Pronunciation measured by Azure Speech';
  return null;
}

function assessmentResult(state) {
  const { scoreEvidence, objectiveResults, speechEvidence: speech, outputs } = state.result;
  const label = measurementLabel(scoreEvidence);
  const answers = label && scoreEvidence.source === 'objective' ? objectiveResults : [];
  const pronunciation = label && scoreEvidence.source === 'azure-pronunciation' ? speech?.pronunciation : null;
  const metrics = ['accuracy', 'fluency', 'completeness'].filter(key => isScore(pronunciation?.[key]));
  return `<section class="card feedback-card" style="margin-top:20px"><div class="card-header"><h3>Your feedback</h3>${icon('spark')}</div>
    ${label ? `<div class="score">${scoreEvidence.value}<span> / 100 · ${label}</span></div>` : `<p class="small muted">${speech ? 'Transcription feedback' : 'Informal AI feedback'}</p>`}
    <p>${e(outputs.assessment.feedback)}</p>
    ${answers?.map(item => `<div class="answer-result ${item.correct ? '' : 'wrong'}"><strong>${item.correct ? 'Correct' : 'Incorrect'}</strong><p dir="auto">${e(item.question)}</p><p>Your answer: ${e(item.answer)}</p>${!item.correct ? `<p>Correct answer: ${e(item.correctAnswer)}</p>` : ''}<p>${e(item.explanation)}</p></div>`).join('') || ''}
    ${speech ? `<div class="activity-content" dir="auto">${e(speech.transcript)}</div>
      ${metrics.length ? `<div class="scores-grid">${metrics.map(key => `<div><strong>${pronunciation[key]}</strong><span>${cap(key)}</span></div>`).join('')}</div>` : ''}
      <p class="small muted">${e(speech.limitation)}</p><p style="margin-top:12px">${e(outputs.speaking?.feedback || '')}</p>
      ${outputs.speaking?.exercises.map(text => `<p class="small" style="margin-top:10px">${e(text)}</p>`).join('') || ''}` : ''}
  </section>`;
}

function vocabulary(state) {
  const { data, busy } = state;
  const due = data.vocabulary.filter(word => Date.parse(word.dueAt) <= Date.now());
  const word = due[0];
  return `${heading('Vocabulary', 'Review words when they’re due, or search your saved collection.')}<div class="workspace-grid"><div>${word ? `<section class="card flashcard"><div class="eyebrow">${due.length} WORD${due.length === 1 ? '' : 'S'} TO REVIEW ${state.demo ? '· SAMPLE' : ''}</div><h2 dir="auto">${e(word.term)}</h2>${state.flashRevealed ? `<div class="translation" dir="auto" tabindex="-1">${e(word.translation)}</div><p class="example" dir="auto">${e(word.example)}</p><div class="review-ratings">${['again', 'hard', 'good', 'easy'].map(rating => button(cap(rating), 'review', 'btn btn-light', `data-word="${e(word.id)}" data-rating="${rating}"`, busy)).join('')}</div><p class="small muted" style="margin-top:18px">Rate your recall honestly. Your next review is scheduled from this rating.</p>` : button('Reveal the meaning', 'reveal', 'btn btn-light', '', busy)}</section>` : `<section class="card">${empty('cards', data.vocabulary.length ? 'You’re up to date.' : 'Your vocabulary starts here.', data.vocabulary.length ? 'Your next reviews will appear when they are due. Keep learning through conversations and activities.' : 'Your agents save useful words from real conversations and lessons, with examples and a review schedule.', button('Start a conversation →', 'start-conversation'))}</section>`}<div class="section-top"><h2>Your word collection</h2><span class="small muted">${data.stats.totalWords} words</span></div><div class="card"><input class="search-input" id="word-search" placeholder="Find a word…" aria-label="Search vocabulary"><div class="vocabulary-scroll" role="region" aria-label="Saved vocabulary" tabindex="0"><table class="vocabulary-table"><thead><tr><th scope="col">Word</th><th scope="col">Meaning</th><th scope="col">${state.demo ? 'Repetitions' : 'Lifetime reviews'}</th><th scope="col">Next review</th></tr></thead><tbody>${data.vocabulary.map(word => `<tr data-word-search="${e((word.term + ' ' + word.translation).toLowerCase())}"><td dir="auto">${e(word.term)}</td><td dir="auto">${e(word.translation)}</td><td>${state.demo ? word.repetitions : word.reviewCount ?? '—'}</td><td>${Date.parse(word.dueAt) <= Date.now() ? 'Due now' : new Date(word.dueAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</td></tr>`).join('')}</tbody></table></div><p id="vocabulary-empty" class="vocabulary-empty small muted" role="status" ${data.vocabulary.length ? 'hidden' : ''}>Saved words will appear here.</p></div></div><aside><section class="card feedback-card"><div class="card-header"><h3>A little, often</h3>${icon('leaf')}</div><p>Words you find difficult return sooner. Words you recall easily get a longer interval.</p><p style="margin-top:12px">${e(latest(state, 'vocabulary')?.advice || 'Try using each word in a sentence of your own before revealing its meaning.')}</p></section><section class="card feedback-card"><div class="card-header"><h3>Connected to your journey</h3>${icon('path')}</div><p>Your recall history goes to your Assessment, Learning Path, and Progress Agents to shape your next activities.</p></section></aside></div>`;
}

function path(state) {
  const plan = state.data.plan;
  return `${heading('Learning path', 'A practice plan based on your goals, available time, and recent work.', button(`${icon('refresh')}Update my plan`, 'build-plan', 'btn btn-light', '', state.busy))}${plan ? `<section class="card plan-intro"><div class="eyebrow">${state.demo ? 'SAMPLE LEARNING PLAN' : 'YOUR PERSONAL LEARNING PLAN'}</div><h2>${e(plan.title)}</h2><p>${e(plan.rationale)}</p><div class="focus-chips">${plan.focus.map(focus => `<span>${e(focus)}</span>`).join('')}</div></section>${plan.activities.map((activity, i) => `<section class="card plan-item"><div class="plan-number">${String(i + 1).padStart(2, '0')}</div><div><h3>${e(activity.title)}</h3><p>${e(activity.objective)}</p></div><span class="plan-time">${icon('clock')} ${activity.durationMinutes} min</span>${button(`${icon(kindIcons[activity.kind])}Let’s practice`, 'generate', 'btn btn-light', `data-kind="${e(activity.kind)}" data-focus="${e(activity.objective)}"`, state.busy)}</section>`).join('')}<p class="small muted">These are recommended activities. Completing real practice gives your agents evidence to update the plan. Every practice tool is available at every level.</p>` : `<section class="card">${empty('path', 'Where would you like to go?', 'Your Learning Path Agent uses your goals, level, available time, and performance to create a practical learning plan.', button(`${icon('spark')}Build my learning plan`, 'build-plan', 'btn', '', state.busy))}</section>`}`;
}

function learningEvidence(analytics, full = false) {
  if (!analytics) return '';
  const { weekly, calendar, month, skills, lessons, wordsThisMonth, sessions, grammarChecks } = analytics;
  const card = `<section class="card learning-evidence"><div class="card-header"><h3>${full ? 'Learning activity' : 'Streak calendar'}</h3>${icon('flame')}</div>
    <p>${weekly.sessions ? `${weekly.sessions} ${weekly.sessions === 1 ? 'interaction' : 'interactions'} in the last seven days · ${recordedDuration(weekly)}` : 'Complete an activity to start your streak.'}</p>
    <div class="streak-calendar" aria-label="Last 28 days of practice, UTC">${calendar.map(day => `<span class="${day.active ? 'active' : ''}" title="${day.date} · ${day.active ? 'Practised' : 'No practice'}" aria-label="${day.date} · ${day.active ? 'Practised' : 'No practice'}">${Number(day.date.slice(-2))}</span>`).join('')}</div>
    <dl class="learning-totals"><div><dt>Learning time</dt><dd>${recordedDuration(analytics)}</dd></div><div><dt>Lessons completed</dt><dd>${lessons}</dd></div><div><dt>New words this month</dt><dd>${wordsThisMonth}</dd></div></dl>
    ${!full ? `<p class="small muted">${skills.find(skill => skill.id === 'grammar').score === null ? 'Grammar accuracy needs a scored grammar exercise.' : `Grammar accuracy ${skills.find(skill => skill.id === 'grammar').score}% this month.`} ${skills.find(skill => skill.id === 'speaking').sessions ? `${skills.find(skill => skill.id === 'speaking').sessions} measured speaking sessions this month.` : ''}</p>` : ''}</section>`;
  if (!full) return card;
  return `<div class="evidence-grid">${card}<section class="card learning-evidence"><div class="card-header"><h3>Skill evidence</h3>${icon('target')}</div>
    ${skills.map(skill => `<div class="evidence-row"><strong>${e(skill.label)}</strong>${skill.score === null ? `<span class="small muted">Needs practice evidence${skill.id === 'grammar' && grammarChecks ? ` · ${grammarChecks} checker uses` : ''}</span>` :
        `<meter min="0" max="100" value="${skill.score}" aria-label="${e(skill.label)}"></meter><span>${skill.score}%</span><small>${e(skill.evidence)} · ${skill.sessions} sessions this month${skill.previousScore !== null ? ` · ${skill.previousScore}% in the previous period` : ''}</small>`}</div>`).join('')}
    <p class="small muted">${analytics.weakArea ? e(analytics.recommendation.reason) : 'A weak area is shown after at least two measured sessions indicate a practice need.'}</p>
  </section><section class="card learning-evidence"><div class="card-header"><h3>Monthly comparison</h3>${icon('chart')}</div>
    ${sessions ? `<dl class="learning-totals"><div><dt>${month.currentFrom} to ${month.currentTo}</dt><dd>${month.current.sessions} interactions · ${recordedDuration(month.current)}</dd></div><div><dt>${month.previousFrom} to ${month.previousTo}</dt><dd>${month.previous.sessions} interactions · ${recordedDuration(month.previous)}</dd></div></dl>` : '<p class="small muted">Recorded practice will fill this comparison.</p>'}
  </section></div>`;
}

function historyScore(attempt) {
  const evidence = attempt.scoreEvidence;
  const label = measurementLabel(evidence);
  if (label) return `${evidence.value}/100 · ${label}`;
  if (attempt.kind === 'vocabulary') return 'Self-reported recall';
  if (attempt.kind === 'speaking' && attempt.result?.speechEvidence?.transcript) return 'Transcription feedback';
  return attempt.result?.assessment ? 'Informal AI feedback' : 'No assessment evidence';
}

function latestAssessment(attempts) {
  const attempt = attempts.find(item => measurementLabel(item.scoreEvidence) || item.result?.assessment || item.result?.speechEvidence?.transcript);
  const assessment = attempt?.result?.assessment;
  const strengths = assessment?.strengths || [];
  const topics = assessment?.topics || [];
  const feedback = (attempt?.kind === 'speaking' ? attempt.result?.speaking?.feedback : '') || assessment?.feedback;
  return `<section class="card feedback-card"><div class="card-header"><h3>Your latest assessment</h3>${icon('target')}</div>
    ${attempt ? `<p class="small muted">${e(historyScore(attempt))}</p>${feedback ? `<p>${e(feedback)}</p>` : ''}
      ${strengths.length ? `<div class="focus-chips">${strengths.map(text => `<span>${e(text)}</span>`).join('')}</div>` : ''}
      ${topics.length ? `<div class="section-top"><h3>Areas to practice</h3></div><ul>${topics.map(({ topic }) => `<li>${e(topic)}</li>`).join('')}</ul>` : ''}`
    : '<p class="small muted">Feedback and measured results will appear here after you complete a learning activity.</p>'}
  </section>`;
}

function progress(state) {
  const { data, busy, demo } = state;
  const insights = data.insights || latest(state, 'progress');
  const recommendation = data.analytics?.recommendation || insights?.recommendation;
  const weekly = data.analytics?.weekly ?? { seconds: data.stats.weeklySeconds };
  return `${heading('Progress', 'Review your practice time, completed activities, and measured skill results.', button(`${icon('refresh')}Analyze my progress`, 'analyze-progress', 'btn btn-light', '', busy))}${learningEvidence(data.analytics, true)}
    <div class="stats-row" style="margin:0 0 24px">
      <div class="stat"><span class="stat-icon">${icon('flame')}</span><div><strong>${data.stats.streak}<span>days</span></strong><p>Practice streak</p></div></div>
      <div class="stat"><span class="stat-icon">${icon('clock')}</span><div><strong>${duration(weekly.seconds)}</strong><p>Practice this week</p></div></div>
      <div class="stat"><span class="stat-icon">${icon('cards')}</span><div><strong>${demo ? data.stats.practicedWords : data.stats.totalReviews ?? '—'}</strong><p>${demo ? 'Words at 3+ repetitions' : 'Lifetime vocabulary reviews'}</p></div></div>
    </div>
    <div class="workspace-grid"><div>
      <section class="card feedback-card"><div class="card-header"><h3>${demo ? 'Sample progress insight' : 'Your Progress Agent’s view'}</h3>${icon('chart')}</div>
        ${insights ? `<p>${e(insights.summary)}</p><ul>${insights.insights.map(text => `<li>${e(text)}</li>`).join('')}</ul>` : empty('chart', 'Let your practice tell the story.', 'Complete a conversation, a lesson, or a vocabulary review to give your agents evidence to work with.')}
      </section>
      ${demo ? '' : latestAssessment(data.attempts)}
      <section class="card"><div class="card-header"><h3>Activity history</h3><span class="small muted">${data.stats.sessions} completed interactions</span></div>
        ${data.attempts.length ? data.attempts.map(attempt => `<div class="word-row"><strong>${e(cap(attempt.kind))}</strong><span>${e(historyScore(attempt))}</span><span>${dateLabel(attempt.createdAt)}</span></div>`).join('') : `<p class="small muted">${demo ? 'This preview shows sample statistics. Real activity appears after you sign in and practice.' : 'Your completed learning interactions will appear here.'}</p>`}
      </section>
    </div><aside><section class="card"><div class="card-header"><h3>Your week of practice</h3>${icon('clock')}</div>${weekChart(data.analytics?.week ?? data.stats.week)}
      ${weekly.seconds ? '' : `<p class="muted small">${weeklyPractice(weekly)}</p>`}
      ${demo ? '' : `<p class="small muted" style="margin-top:15px">${practiceTiming}</p>`}
      </section>${recommendation ? `<section class="card next-card"><div class="eyebrow">NEXT BEST ACTIVITY</div><h3>${e(recommendation.title)}</h3><p>${e(recommendation.reason)}</p>${button('Take the next step →', 'recommended', 'btn btn-light', '', busy)}</section>` : ''}
    </aside></div>`;
}

function team(state) {
  const icons = { tutor: 'chat', speaking: 'mic', grammar: 'pen', vocabulary: 'cards', learningPath: 'path', assessment: 'target', progress: 'chart', content: 'book' };
  const runs = state.data.runs;
  const active = runs.find(run => run.status === 'running');
  return `${heading('Your AI team', `${state.status.agents?.length || 14} agents, one shared understanding of your language journey.`)}<section class="card orchestration-card"><span class="tutor-avatar">${icon('spark')}</span><div><h2>Your AI Agent Orchestrator</h2><p>Coordinates specialized agents, shares relevant learner memory, and combines their results. Real learning updates are saved together after each successful workflow.</p></div></section><div class="agents-grid">${(state.status.agents || []).map(agent => {
    const step = active?.steps.find(step => step.agent === agent.id);
    return `<section class="card agent-card"><span class="tutor-avatar">${icon(icons[agent.id])}</span><h3>${e(agent.name)}</h3><p>${e(agent.description)}</p><span class="status-dot ${state.status.ai.configured ? 'ready' : ''}" data-agent-status="${e(agent.id)}">${step?.status === 'running' ? 'Running in current workflow' : state.status.ai.configured ? 'Available for live workflows' : 'Requires AI configuration'}</span></section>`;
  }).join('')}</div><div class="section-top"><h2>Actual workflow history</h2>${button('Provider setup', 'setup', 'btn btn-ghost')}</div><section class="card">${runs.length ? runs.map(run => `<div class="trace"><div class="trace-heading"><strong>${e(cap(run.workflow.replace(/([A-Z])/g, ' $1')))}</strong><span>${e(run.status)} · ${new Date(run.startedAt).toLocaleTimeString()}</span></div><div class="trace-steps">${run.steps.map(step => `<span class="trace-step ${e(step.status)}">${e(step.agent === 'speechService' ? 'Speech service' : state.status.agents.find(agent => agent.id === step.agent)?.name || step.agent)} · ${e(step.status)}</span>`).join('')}</div>${run.errorCode ? `<p class="run-error">${e(run.errorCode)} · Learning updates were not saved for this run.</p>` : ''}</div>`).join('') : `<p class="small muted">${state.demo ? 'This preview contains no agent runs. Sign in and use a configured AI provider to run a real workflow.' : 'Your first agent workflow will appear here with the agents invoked and their actual status.'}</p>`}</section>`;
}
