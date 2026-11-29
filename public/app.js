import { sample } from './demo.js';
import { renderShell, routes, escapeHTML as e } from './views.js';
import { icon } from './icons.js';
import { Recorder, speak } from './audio.js';
import { routeTools, routeFor, languageOptions } from './eco-views.js';
import { toolCatalog, learningResources, translationTools } from './catalog.js';
import { languageMap } from './languages.js';
import { LinguaGuide } from './linguaguide.js';
import { maxExtractedTextLength, recognizeImageText, validateOcrImage } from './image-ocr.js';
import { extractPdf, inspectPdf, pdfLimits, validatePdfFile, validatePdfRange } from './pdf-extraction.js';

const app = document.querySelector('#app');
const modal = document.querySelector('#modal');
const state = {
  route: Object.hasOwn(routes, location.hash.slice(1)) ? location.hash.slice(1) : 'dashboard',
  data: null, dashboardError: null, signedIn: false,
  status: { ai: { configured: false }, speech: { configured: false }, agents: [] },
  demo: true, busy: false, practiceKind: 'lesson', result: null, flashRevealed: false, mobileOpen: false,
  error: null, draft: '', recording: false, audioBase64: null,
  selectedTool:null, toolDraft:null, toolResult:null, toolUpload:null, toolAudioBase64:null, toolConversationId:null, searchResults:[],
  imageOcr: {},
};
state.selectedTool = routeTools[state.route] || null;
let cameraStream;
let imageOcrJob;
let pdfJob;
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const mobileNavigation = matchMedia('(max-width: 760px)');
mobileNavigation.addEventListener('change', event => {
  if (!event.matches && state.mobileOpen) {
    state.mobileOpen = false;
    render();
    app.querySelector('.nav-item.active')?.focus();
  }
});
function applyTheme() {
  const choice = (!state.demo && state.data?.preferences?.theme) || localStorage.getItem('lingua-theme') || 'system';
  state.theme = choice === 'system' ? systemTheme.matches ? 'dark' : 'light' : choice;
  document.documentElement.dataset.theme = state.theme;
}
systemTheme.addEventListener('change', () => { applyTheme(); render(); });
let visibleStarted = document.hidden ? null : performance.now();
let visibleSeconds = 0;
const recorder = new Recorder();
const elapsed = () => Math.min(3600, Math.round(visibleSeconds + (visibleStarted === null ? 0 : (performance.now() - visibleStarted) / 1000)));
function resetTimer() { visibleSeconds = 0; visibleStarted = document.hidden ? null : performance.now(); }
document.addEventListener('visibilitychange', () => {
  if (document.hidden && visibleStarted !== null) {
    visibleSeconds += (performance.now() - visibleStarted) / 1000;
    visibleStarted = null;
  } else if (!document.hidden && visibleStarted === null) visibleStarted = performance.now();
});
let toastTimer;
function toast(message) {
  const element = document.querySelector('#toast'); element.textContent = message; element.classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => element.classList.remove('visible'), 5500);
}
async function api(path, body) {
  let response;
  try { response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('The app server could not be reached. Check that it is running and try again.'); }
  let result;
  try { result = await response.json(); } catch { throw new Error('The app server returned an unreadable response.'); }
  if (!response.ok) {
    const error = new Error(result.error?.message || 'This request could not be completed.');
    error.code = result.error?.code; error.status = response.status; throw error;
  }
  return result;
}
const guide = new LinguaGuide(document.querySelector('#linguaguide'), {
  api, notify: toast, showAuth: () => showAuth('login'),
  getPage: () => ({ page: state.route, tool: state.selectedTool }),
  startActivity: kind => {
    if (!['lesson', 'grammar', 'speaking', 'listening', 'writing'].includes(kind) || state.busy || state.recording || state.recordingPending || state.uploadPending || state.cameraPending) return false;
    generate(kind).catch(error => toast(error.message));
    return true;
  },
  openFeature: (route, tool) => {
    if (!Object.hasOwn(routes, route) || (tool && !toolCatalog.some(item => item.id === tool))) return false;
    return tool ? openTool(tool) : navigate(route);
  },
});
function render() {
  const focused = document.activeElement;
  const inApp = focused !== app && app.contains(focused);
  const selector = inApp && (focused.id ? `#${CSS.escape(focused.id)}` : focused.matches('button') && Object.entries(focused.dataset).map(([name, value]) => {
    const attribute = name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    return `[data-${attribute}="${CSS.escape(value)}"]`;
  }).join(''));
  const index = selector ? [...app.querySelectorAll(selector)].indexOf(focused) : -1;
  const navScroll = app.querySelector('.main-navigation')?.scrollTop || 0;
  if (state.data) guide.setUser(state.demo ? null : state.data.user.id);
  guide.root.hidden = !state.data;
  guide.root.inert = !state.data || state.mobileOpen;
  applyTheme();
  app.innerHTML = renderShell(state);
  const title = app.querySelector('main h1');
  title.id = 'page-title';
  title.tabIndex = -1;
  document.title = `${routes[state.route][1]} · Lingua`;
  const navigation = app.querySelector('.main-navigation');
  if (navigation) navigation.scrollTop = navScroll;
  if (index >= 0) app.querySelectorAll(selector)[index]?.focus({ preventScroll: true });
  const video = document.querySelector('#camera-feed');
  if (video && cameraStream) {
    video.muted = true;
    video.srcObject = cameraStream;
    video.play().catch(() => {
      if (!video.isConnected || !state.cameraActive) return;
      video.controls = true;
      document.querySelector('#ocr-error').textContent = 'Select Play to start the camera preview.';
    });
  }
  const messages = document.querySelector('#chat-messages');
  if (messages) messages.scrollTop = messages.scrollHeight;
}
function focusPage() { app.querySelector('#page-title').focus({ preventScroll: true }); }
let dashboardVersion = 0;
let dashboardScope;
let statusLoaded = false;

function showDashboardLoading() {
  state.data = null;
  state.dashboardError = null;
  state.mobileOpen = false;
  render();
}
async function refresh() {
  const version = ++dashboardVersion;
  if (!state.data) showDashboardLoading();
  try {
    if (!statusLoaded) {
      const status = await api('/api/status');
      if (version !== dashboardVersion) return false;
      state.status = status;
      statusLoaded = true;
    }
    const session = await api('/api/session');
    if (version !== dashboardVersion) return false;
    state.signedIn = Boolean(session.user);
    if (!session.user) {
      resetPrivateState();
      dashboardScope = null;
      state.practiceKind = 'lesson';
      state.demo = true;
      state.data = structuredClone(sample);
      return true;
    }
    const scope = { userId: session.user.id, language: session.profile.language };
    const changed = dashboardScope?.userId !== scope.userId || dashboardScope?.language !== scope.language;
    if (changed) {
      if (dashboardScope?.userId !== scope.userId) guide.setUser(null);
      resetPrivateState();
      if (state.data) showDashboardLoading();
    }
    const dashboard = await api('/api/dashboard');
    if (version !== dashboardVersion) return false;
    if (dashboard.user?.id !== scope.userId || dashboard.profile?.language !== scope.language) {
      throw new Error('Your account or learning language changed while loading. Try again.');
    }
    state.data = dashboard;
    state.demo = false;
    dashboardScope = scope;
    if (changed) {
      state.practiceKind = dashboard.activity?.kind || 'lesson';
      resetTimer();
    }
    if (!state.result && dashboard.activity?.completedAt) {
      const attempt = dashboard.attempts.find(item => item.activityId === dashboard.activity.id);
      if (attempt) state.result = { language: scope.language, outputs: attempt.result, speechEvidence: attempt.result.speechEvidence,
        objectiveResults: attempt.result.objectiveResults, scoreEvidence: attempt.scoreEvidence };
    }
    return true;
  } catch (error) {
    if (version !== dashboardVersion) return false;
    state.data = null;
    state.dashboardError = error.message;
    state.mobileOpen = false;
    render();
    focusPage();
    return false;
  }
}
function resetPrivateState() {
  state.result = null; state.completedActivityId = null; state.toolResult = null; state.toolDraft = null;
  clearToolUpload();
  state.imageOcr = {};
  state.toolAudioBase64 = null; state.audioBase64 = null; state.toolConversationId = null; state.draft = ''; state.searchResults = [];
  state.activityAnswers = []; state.writingDraft = ''; state.flashRevealed = false;
  state.error = null;
  closeCamera();
}
function navigate(route) {
  if (state.busy || state.recording || state.recordingPending || state.uploadPending || state.cameraPending) { toast('Finish the current activity before moving to another page.'); return false; }
  state.route = route; state.mobileOpen = false; state.error = null; location.hash = route; resetTimer();
  closeCamera();
  if (state.toolUpload?.image || state.toolUpload?.pdf) clearToolUpload();
  state.imageOcr = {};
  state.selectedTool = routeTools[route] || null; render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  focusPage();
  return true;
}
window.addEventListener('hashchange', () => {
  const route = location.hash.slice(1);
  if (Object.hasOwn(routes, route) && route !== state.route) {
    if (!navigate(route)) history.replaceState(null, '', `#${state.route}`);
  }
});
function toggleMobileNavigation() {
  if (!mobileNavigation.matches) return;
  state.mobileOpen = !state.mobileOpen;
  render();
  app.querySelector(state.mobileOpen ? '.mobile-sidebar-close' : '.mobile-menu').focus();
}
function authorize(speech = false) {
  if (!state.data) return false;
  if (state.demo) { showAuth('register'); return false; }
  if (!state.status.ai.configured || (speech && !state.status.speech.configured)) { showSetup(); return false; }
  return true;
}
function authorizeTool(id, input = {}) {
  if (!state.data) return false;
  const tool = toolCatalog.find(tool => tool.id === id);
  if (id === 'tts') return true;
  if (state.demo) { showAuth(); return false; }
  const needs = [...(tool?.needs || [])];
  if (input.fileBase64 && (tool?.input === 'image' || /\.pdf$/i.test(input.filename))) needs.push('ocr');
  if (needs.some(need => !state.status[need]?.configured)) { showSetup(); return false; }
  return true;
}
async function runWorkflow(workflow, input = {}) {
  if (state.busy || state.recording || state.recordingPending || !(workflow === 'tool' ? authorizeTool(input.tool, input) : authorize(workflow === 'speaking'))) return null;
  const scope = dashboardScope;
  state.busy = true; state.error = null; render();
  let polling = false;
  const poll = async () => {
    if (polling) return; polling = true;
    try {
      const { runs } = await api('/api/runs');
      if (!state.busy) return;
      const active = runs.find(run => run.status === 'running');
      const running = active?.steps.filter(step => step.status === 'running') || [];
      const text = document.querySelector('#busy-text');
      if (text && running.length) text.textContent = `Running: ${running.map(step => ({ speechService:'speech recognition', ocrService:'text extraction', documentParser:'reading document', websiteReader:'reading web text', translationService:'translation service' })[step.agent] || state.status.agents.find(agent => agent.id === step.agent)?.name || step.agent).join(' + ')}…`;
      for (const element of document.querySelectorAll('[data-agent-status]')) {
        element.textContent = running.some(step => step.agent === element.dataset.agentStatus) ? 'Running in current workflow' : 'Available for live workflows';
      }
    } catch { /* The workflow request owns error reporting; avoid poll-driven duplicate errors. */ }
    finally { polling = false; }
  };
  const timer = setInterval(poll, 1400);
  try {
    const result = await api(workflow === 'tool' ? `/api/tools/${input.tool}` : `/api/workflows/${workflow}`, input);
    state.result = result;
    if (workflow === 'tool') {
      state.toolResult = { ...result, tool:input.tool };
      if (result.toolResult?.conversationId) state.toolConversationId = result.toolResult.conversationId;
    }
    if (!await refresh() || state.demo || dashboardScope.userId !== scope.userId || dashboardScope.language !== scope.language) return null;
    if (result.activity && result.language === state.data.profile.language) { state.data.activity = result.activity; state.practiceKind = input.kind === 'quiz' && state.practiceKind === 'grammar' ? 'grammar' : result.activity.kind; state.completedActivityId = null; }
    if (result.outputs?.progress && result.language === state.data.profile.language) state.data.insights = result.outputs.progress;
    if (workflow === 'conversation') state.draft = '';
    if (['assessActivity', 'speaking'].includes(workflow)) state.completedActivityId = input.activityId;
    if (workflow === 'review') state.flashRevealed = false;
    resetTimer(); return result;
  } catch (error) {
    state.error = error.message;
    if (error.status === 401) {
      resetPrivateState();
      guide.setUser(null);
      showDashboardLoading();
      if (await refresh() && state.demo) showAuth('login');
    }
    return null;
  } finally {
    clearInterval(timer);
    if (state.data && !state.demo && state.error) {
      const data = state.data;
      try {
        const { runs } = await api('/api/runs?scope=language');
        if (state.data === data) data.runs = runs;
      } catch { /* Preserve the main request error. */ }
    }
    state.busy = false;
    render();
  }
}
async function generate(kind = state.practiceKind, focus = '') {
  if (state.recording || state.recordingPending) { toast('Stop your recording before creating another activity.'); return; }
  if (kind === 'conversation') { if (authorize()) navigate('conversation'); return; }
  if (kind === 'vocabulary') { if (authorize()) navigate('vocabulary'); return; }
  if (!authorize()) return;
  state.practiceKind = kind; state.result = null; state.completedActivityId = null; state.audioBase64 = null; state.activityAnswers = []; state.writingDraft = '';
  navigate('practice');
  const actualKind = kind === 'grammar' ? 'quiz' : kind;
  await runWorkflow('createActivity', { kind: actualKind, skill: kind === 'grammar' ? 'grammar' : undefined, focus: focus || (kind === 'grammar' ? 'Grammar patterns from my recent mistakes' : undefined) });
}

function modalHeader(title, description) {
  return `<div class="modal-header"><h2 id="modal-title" tabindex="-1">${e(title)}</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Close dialog">${icon('close')}</button></div><p class="modal-description" id="modal-description">${e(description)}</p>`;
}
function openModal(html, kind = '') {
  if (modal.open && modal.querySelector('#auth-form[aria-busy="true"]')) return;
  modal.dataset.kind = kind;
  modal.innerHTML = html;
  modal.scrollTop = 0;
  if (!modal.open) modal.showModal();
  (modal.querySelector('[data-initial-focus]') || modal.querySelector('#modal-title'))?.focus({ preventScroll: true });
}
function profileFields(profile = { language: 'Spanish', nativeLanguage: 'English', level: 'A2', dailyMinutes: 20, goal: 'Feel confident in everyday conversations and travel.' }) {
  const options = (values, selected) => values.map(value => `<option value="${e(value)}" ${value === selected ? 'selected' : ''}>${e(value)}</option>`).join('');
  return `<div class="form-grid"><div class="form-field"><label for="language">I’m learning</label><select id="language" name="language">${languageOptions(profile.language)}</select></div><div class="form-field"><label for="native-language">Explain things in</label><select id="native-language" name="nativeLanguage">${languageOptions(profile.nativeLanguage)}</select></div><div class="form-field"><label for="level">My current level</label><select id="level" name="level">${options(state.status.levels || ['A1','A2','B1','B2','C1','C2'],profile.level)}</select></div><div class="form-field"><label for="daily-minutes">Daily goal (minutes)</label><input id="daily-minutes" name="dailyMinutes" type="number" min="5" max="120" value="${profile.dailyMinutes}" required></div></div><div class="form-field" style="margin-top:16px"><label for="goal">What would you like to achieve?</label><textarea id="goal" name="goal" rows="2" maxlength="500" required>${e(profile.goal)}</textarea></div><details class="tool-advanced"><summary>Teaching style, region, and learning focus</summary><div class="form-grid"><div class="form-field"><label for="accent">Regional locale</label><select id="accent" name="accent">${options((languageMap[profile.language]?.variants || []).map(locale => locale),profile.accent || languageMap[profile.language]?.locale)}</select></div><div class="form-field"><label for="teaching-style">Teaching style</label><select id="teaching-style" name="teachingStyle">${options(['supportive','direct','socratic'],profile.teachingStyle || 'supportive')}</select></div><div class="form-field"><label for="training-focus">Learning focus</label><select id="training-focus" name="trainingFocus">${options(['general','exam','business','travel','culture'],profile.trainingFocus || 'general')}</select></div><div class="form-field"><label for="dialect">Dialect / regional preference</label><input id="dialect" name="dialect" maxlength="100" value="${e(profile.dialect || '')}" placeholder="Optional regional expressions"></div></div><p class="feature-note">Text teaching follows your regional preference when practical. Audio capabilities depend on the provider and installed voices.</p></details>`;
}
function showAuth(mode = 'register') {
  const register = mode === 'register';
  const email = modal.open ? modal.querySelector('#auth-form #email')?.value || '' : '';
  openModal(`<div class="auth-layout">
    <aside class="auth-brand" aria-hidden="true">
      <div class="brand"><span class="brand-mark">l.</span><span class="brand-name">lingua<span>.</span></span></div>
      <div class="auth-brand-copy"><p>Make the language<br>your own.</p><span>Practice conversations, learn useful words, and build confidence at your pace.</span></div>
      <div class="auth-motif"><span>¡Hola!</span><span>Bonjour</span></div>
    </aside>
    <div class="auth-content">
      ${modalHeader(register ? 'Create your account' : 'Welcome back', register ? 'Set up your first learning language.' : 'Sign in to continue learning.')}
      <form id="auth-form" data-mode="${mode}">
        <div class="auth-credentials">
          ${register ? '<div class="form-field"><label for="name">Your name</label><input id="name" name="name" autocomplete="given-name" maxlength="60" required data-initial-focus aria-describedby="name-error"><small id="name-error" class="field-error"></small></div>' : ''}
          <div class="form-field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required ${register ? '' : 'data-initial-focus'} value="${e(email)}" aria-describedby="email-error"><small id="email-error" class="field-error"></small></div>
          <div class="form-field"><label for="password">Password</label>
            <div class="password-control"><input id="password" name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" minlength="10" maxlength="128" required aria-describedby="${register ? 'password-hint ' : ''}password-error"><button type="button" class="password-toggle" data-action="password-visibility" aria-controls="password" aria-label="Show password">Show</button></div>
            ${register ? '<small class="field-hint" id="password-hint">Use 10–128 characters.</small>' : ''}<small id="password-error" class="field-error"></small>
          </div>
        </div>
        ${register ? `<fieldset class="auth-profile"><legend>Your learning preferences</legend>${profileFields()}</fieldset>` : ''}
        <p class="form-error" id="form-error" role="alert"></p>
        <button class="btn form-submit" type="submit">${register ? 'Create account' : 'Sign in'} ${icon('arrow')}</button>
      </form>
      <p class="auth-switch">${register ? 'Already have an account?' : 'New here?'} <button type="button" data-action="auth-mode" data-mode="${register ? 'login' : 'register'}">${register ? 'Sign in' : 'Create an account'}</button></p>
      ${!state.status.ai.configured ? '<p class="field-hint">Account creation is available. Live learning requires your server administrator to configure an AI provider.</p>' : ''}
    </div></div>`, 'auth');
}

function authFieldError(field, message = '') {
  const feedback = field.form.querySelector(`#${field.id}-error`);
  if (!feedback) return;
  feedback.textContent = message;
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
}

function setAuthPending(form, pending) {
  form.setAttribute('aria-busy', String(pending));
  modal.querySelectorAll('[type="submit"], [data-action="auth-mode"], [data-action="close-modal"]').forEach(control => { control.disabled = pending; });
  const submit = form.querySelector('[type="submit"]');
  const signingIn = form.dataset.mode === 'login';
  if (pending) submit.innerHTML = `<span class="spinner" aria-hidden="true"></span>${signingIn ? 'Signing in…' : 'Creating account…'}`;
  else submit.innerHTML = `${signingIn ? 'Sign in' : 'Create account'} ${icon('arrow')}`;
}
function showSettings() {
  if (state.recording || state.recordingPending) { toast('Stop your recording before changing learning preferences.'); return; }
  if (state.demo) { showAuth(); return; }
  openModal(`${modalHeader('Make it your journey.', 'Your agents use these preferences to adapt the difficulty, focus, and pace.')}<form id="settings-form">${profileFields(state.data.profile)}<p class="small muted">Each target language keeps its own preferences and learning history. All tools remain available at every level.</p><p class="form-error" id="form-error" role="alert"></p><button class="btn form-submit" type="submit">Save my preferences</button></form><div class="row-actions" style="margin-top:20px">${buttonHTML('Provider setup','setup')}${buttonHTML('Add language','add-language')}${buttonHTML('Sign out','logout')}</div>`);
}
function buttonHTML(label, action) { return `<button class="btn btn-ghost" data-action="${action}">${label}</button>`; }
function showLanguagePicker() {
  if (state.demo) { showAuth(); return; }
  openModal(`${modalHeader('Choose your learning language.','Each language keeps its own goals, vocabulary, and progress.')}<div class="language-picker-list">${state.data.profiles.map(profile => `<button class="language-picker-item" data-action="switch-language" data-language="${e(profile.language)}"><span class="language-dot">${e(profile.language.slice(0,2).toUpperCase())}</span><strong>${e(profile.language)}</strong><span class="small">${e(profile.level)}${profile.language === state.data.profile.language ? ' · Current' : ''}</span></button>`).join('')}</div><div style="margin-top:20px">${buttonHTML('Add another language','add-language')}</div>`);
}
function showAddLanguage() {
  if (state.demo) { showAuth(); return; }
  openModal(`${modalHeader('Add another language.','Your existing learning journeys stay saved.')}<form id="add-language-form">${profileFields({ language:'Kannada',nativeLanguage:state.data.profile.nativeLanguage,level:'A1',dailyMinutes:20,goal:'Build confidence in everyday communication.' })}<label class="checkbox-label"><input name="activate" type="checkbox" checked>Switch to this language after adding</label><p class="form-error" id="form-error" role="alert"></p><button class="btn form-submit" type="submit">Save language profile</button></form>`);
}
function showTranslationPreferences() {
  if (state.demo) { showAuth(); return; }
  const preferences = state.data.preferences;
  openModal(`${modalHeader('Your translation defaults.','Choose the languages and learning options you use most often.')}<form id="translation-preferences-form"><div class="form-field"><label for="default-source">Translate from</label><select id="default-source" name="translationSource">${languageOptions(preferences.translationSource,true)}</select></div><div class="form-field"><label for="default-target">Translate into</label><select id="default-target" name="translationTarget">${languageOptions(preferences.translationTarget)}</select></div><label class="checkbox-label"><input name="learnFromTools" type="checkbox" ${preferences.learnFromTools ? 'checked' : ''}>Offer vocabulary and practice with tool results</label><div class="form-field" style="margin-top:20px"><label for="theme-choice">Appearance</label><select id="theme-choice" name="theme">${['system','light','dark'].map(theme => `<option ${preferences.theme === theme ? 'selected' : ''}>${theme}</option>`).join('')}</select></div><p class="form-error" id="form-error" role="alert"></p><button class="btn form-submit" type="submit">Save preferences</button></form>`);
}
async function switchLanguage(language) {
  if (!state.data) return false;
  if (state.busy || state.recording || state.recordingPending || state.uploadPending || state.cameraPending) {
    toast('Finish your current activity before switching languages.');
    return false;
  }
  modal.close();
  if (state.data.profile.language === language) return true;
  resetPrivateState();
  showDashboardLoading();
  try { await api('/api/profiles/select', { language }); }
  catch (error) {
    if (await refresh()) render();
    toast(error.message);
    return false;
  }
  if (!await refresh()) return false;
  render();
  return !state.demo && state.data.profile.language === language;
}
async function signOut() {
  if (state.busy || state.recording || state.recordingPending || state.uploadPending || state.cameraPending) {
    toast('Finish your current activity first.');
    return;
  }
  modal.close();
  resetPrivateState();
  guide.setUser(null);
  showDashboardLoading();
  try { await api('/api/auth/logout', {}); }
  catch (error) { toast(error.message); }
  if (await refresh()) navigate('dashboard');
}
function currentToolResult() {
  const id = state.selectedTool || routeTools[state.route];
  return (state.toolResult?.tool === id ? state.toolResult.toolResult : null) || state.data.toolHistory?.find(item => item.tool === id)?.result;
}
function openTool(id) {
  if (state.busy || state.recording || state.recordingPending || state.uploadPending || state.cameraPending) { toast('Finish your current activity first.'); return false; }
  const draft = state.toolDraft;
  navigate(routeFor(id));
  clearToolUpload();
  state.selectedTool = id; state.toolResult = null; state.toolDraft = null; state.toolAudioBase64 = null;
  if (id === 'live-conversation' && draft?.sourceLanguage && draft?.targetLanguage) state.toolDraft = { sourceLanguage:draft.sourceLanguage,targetLanguage:draft.targetLanguage,learn:false };
  render();
  return true;
}
function closeCamera() {
  cameraStream?.getTracks().forEach(track => track.stop()); cameraStream = null; state.cameraActive = false;
}
function clearToolUpload() {
  if (state.toolUpload?.preview?.startsWith('blob:')) URL.revokeObjectURL(state.toolUpload.preview);
  imageOcrJob?.abort();
  pdfJob?.abort();
  state.toolUpload = null;
  const { method, language, additionalLanguage } = state.imageOcr;
  state.imageOcr = { method, language, additionalLanguage };
}
async function setImageUpload(image) {
  clearToolUpload();
  state.toolResult = null;
  const ocr = state.imageOcr;
  try {
    await validateOcrImage(image);
    if (state.imageOcr === ocr) state.toolUpload = { image, filename: image.name, preview: URL.createObjectURL(image) };
  } catch (error) {
    if (state.imageOcr === ocr) ocr.error = error.message;
  }
}
async function encodeBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}
async function runPdfJob(upload, label, work) {
  pdfJob?.abort();
  const controller = new AbortController();
  pdfJob = controller;
  upload.error = '';
  upload.progress = { label };
  render();
  document.querySelector('[data-action=cancel-pdf]')?.focus({ preventScroll: true });
  try { await work(controller.signal); }
  catch (error) {
    upload.error = controller.signal.aborted ? 'PDF processing was cancelled.' : error.message;
  } finally {
    if (pdfJob === controller) pdfJob = null;
    upload.progress = null;
    if (state.toolUpload === upload) {
      render();
      const focus = upload.extraction?.text ? '#pdf-extracted-text' : '[data-action=extract-pdf], [data-action=inspect-pdf]';
      document.querySelector(focus)?.focus({ preventScroll: true });
    }
  }
}
function inspectPdfUpload(upload) {
  return runPdfJob(upload, 'Opening PDF', async signal => {
    await validatePdfFile(upload.pdf);
    signal.throwIfAborted();
    upload.validated = true;
    const metadata = await inspectPdf(upload.pdf, { signal });
    if (state.toolUpload !== upload || signal.aborted) return;
    if (upload.preview) URL.revokeObjectURL(upload.preview);
    upload.preview = metadata.preview ? URL.createObjectURL(metadata.preview) : null;
    upload.previewUnavailable = metadata.previewUnavailable;
    upload.pageCount = metadata.pageCount;
    upload.firstPage = 1;
    upload.lastPage = metadata.pageCount <= pdfLimits.pages ? metadata.pageCount : '';
  });
}
function selectPdf(file) {
  clearToolUpload();
  state.toolResult = null;
  state.toolUpload = { pdf: file, filename: file.name };
  return inspectPdfUpload(state.toolUpload);
}
async function extractPdfText() {
  if (state.demo) { showAuth(); return; }
  const upload = state.toolUpload;
  if (!upload?.pageCount || upload.method === 'azure' || upload.progress || state.busy || state.uploadPending) return;
  const form = document.querySelector('#language-tool-form');
  state.toolDraft = toolFormFields(form);
  const start = Number(upload.firstPage), end = Number(upload.lastPage);
  try { validatePdfRange(start, end, upload.pageCount); }
  catch (error) { upload.error = error.message; render(); return; }
  const languages = [form.querySelector('#pdf-ocr-language').value, form.querySelector('#pdf-ocr-additional-language').value];
  await runPdfJob(upload, 'Opening PDF', async signal => {
    const extraction = await extractPdf(upload.pdf, { start, end, languages, signal, onProgress(progress) {
      if (state.toolUpload !== upload || signal.aborted) return;
      upload.progress = progress;
      const label = document.querySelector('#pdf-progress-label');
      const page = document.querySelector('#pdf-page-progress');
      const overall = document.querySelector('#pdf-overall-progress');
      const status = `Page ${progress.page} · ${progress.label}`;
      if (label && label.textContent !== status) label.textContent = status;
      if (Number.isFinite(progress.value)) page?.setAttribute('value', Math.max(0, Math.min(1, progress.value)));
      else page?.removeAttribute('value');
      if (overall) overall.value = progress.completed / progress.total;
    } });
    if (state.toolUpload !== upload) return;
    upload.extraction = extraction;
    upload.extractedText = extraction.text;
  });
}
async function extractImageText() {
  if (state.demo) { showAuth(); return; }
  const upload = state.toolUpload;
  const ocr = state.imageOcr;
  if (!upload?.image || ocr.method === 'azure' || imageOcrJob || state.busy || state.uploadPending) return;
  const form = document.querySelector('#language-tool-form');
  state.toolDraft = toolFormFields(form);
  const languages = [form.querySelector('#ocr-language').value, form.querySelector('#ocr-additional-language').value];
  const controller = new AbortController();
  imageOcrJob = controller;
  delete upload.extractedText;
  ocr.error = '';
  ocr.notice = '';
  ocr.progress = { label: 'Loading OCR engine' };
  render();
  document.querySelector('[data-action=cancel-image-ocr]')?.focus({ preventScroll: true });
  try {
    const text = await recognizeImageText(upload.image, languages, {
      signal: controller.signal,
      onProgress(label, value) {
        if (state.imageOcr !== ocr || controller.signal.aborted) return;
        ocr.progress = { label, value };
        const status = document.querySelector('#ocr-progress-label');
        const meter = document.querySelector('#ocr-progress');
        if (status && status.textContent !== label) status.textContent = label;
        if (Number.isFinite(value)) meter?.setAttribute('value', Math.max(0, Math.min(1, value)));
        else meter?.removeAttribute('value');
      },
    });
    if (state.imageOcr === ocr && !controller.signal.aborted) {
      upload.extractedText = text;
      ocr.notice = text.length > maxExtractedTextLength ? 'Shorten the extracted text to 24,000 characters before translating.' : 'Text ready to review.';
    }
  } catch (error) {
    if (state.imageOcr === ocr) {
      if (controller.signal.aborted) ocr.notice = 'Text extraction cancelled.';
      else ocr.error = error.message || 'Browser OCR could not read this image.';
    }
  } finally {
    imageOcrJob = null;
    ocr.progress = null;
    if (state.imageOcr === ocr) {
      render();
      if (upload.extractedText !== undefined) document.querySelector('#image-extracted-text')?.focus({ preventScroll: true });
      else if (controller.signal.aborted) document.querySelector('[data-action=extract-image-text]')?.focus({ preventScroll: true });
    }
  }
}
async function handleEcosystemAction(action,target) {
  if (state.busy && ['switch-language','add-language','search-result','new-translation-conversation','all-tools','learning-resource','open-tool-practice','tool-skill-practice'].includes(action)) { toast('Wait for the current workflow to finish.'); return true; }
  if (action === 'language-picker') showLanguagePicker();
  else if (action === 'add-language') showAddLanguage();
  else if (action === 'translation-preferences') showTranslationPreferences();
  else if (action === 'switch-language') { if (state.demo) showAuth(); else await switchLanguage(target.dataset.language); }
  else if (action === 'toggle-theme') {
    const theme = state.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('lingua-theme',theme);
    state.data.preferences = { ...state.data.preferences,theme }; render();
    if (!state.demo) { try { await api('/api/preferences',{ theme }); } catch { toast('Theme changed on this device; account preferences could not be saved.'); } }
  }
  else if (action === 'open-tool') openTool(target.dataset.tool);
  else if (action === 'all-tools') {
    if (navigate('tools')) { state.toolResult = null; render(); }
  }
  else if (action === 'tool-category') { state.toolCategory = target.dataset.category; render(); }
  else if (action === 'open-path') navigate('path');
  else if (action === 'learning-resource') { const resource = learningResources.find(item => item.id === target.dataset.resource); if (resource) await generate(resource.id === 'grammar' ? 'grammar' : resource.kind,resource.focus); }
  else if (action === 'search') showSearch();
  else if (action === 'translation-history') showHistory('translations');
  else if (action === 'notifications') showHistory('notifications');
  else if (action === 'history-more') await loadHistory(Number(target.dataset.offset));
  else if (action === 'history-select') {
    const entry = historyPanel?.rows.find(row => row.id === target.dataset.id);
    if (!entry || !translationTools.includes(entry.tool) || !openTool(entry.tool)) return true;
    state.toolDraft = { ...entry.input, ...(entry.input.sourceUrl ? { url: entry.input.sourceUrl } : {}) };
    state.toolResult = { tool: entry.tool, toolResult: entry.result, toolRecordId: entry.id, favourite: entry.favourite };
    modal.close();
    render();
  }
  else if (action === 'favourite-translation') {
    const id = target.dataset.id;
    const item = historyPanel?.rows.find(row => row.id === id) || state.data.toolHistory?.find(row => row.id === id) || state.toolResult;
    const favourite = !item?.favourite;
    await api('/api/translations/favourite', { id, favourite });
    for (const row of state.data.toolHistory || []) if (row.id === id) row.favourite = favourite;
    if (state.toolResult?.toolRecordId === id) state.toolResult.favourite = favourite;
    if (modal.open && historyPanel?.kind === 'translations') await loadHistory();
    render();
    toast(favourite ? 'Saved to favourites.' : 'Removed from favourites.');
  }
  else if (action === 'read-notification') {
    await api('/api/notifications/read', { id: target.dataset.id });
    const data = state.data;
    const { unread } = await api('/api/notifications?scope=language');
    if (data && state.data === data) data.notifications.unread = unread;
    await loadHistory();
    render();
  }
  else if (action === 'share-translation') {
    const result = currentToolResult();
    if (!result) return true;
    try {
      if (navigator.share && (!navigator.canShare || navigator.canShare({ text: result.text }))) await navigator.share({ text: result.text });
      else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(result.text); toast('Translation copied to share.'); }
      else throw new Error('Sharing is unavailable on this device. Select and copy the translation.');
    } catch (error) { if (error.name !== 'AbortError') throw error; }
  }
  else if (action === 'search-result') {
    const result = state.searchResults[Number(target.dataset.index)]; if (!result) return true;
    modal.close();
    if (result.type === 'tool') openTool(result.id);
    else if (result.type === 'resource') { const resource = learningResources.find(item => item.id === result.id); if (resource) await generate(resource.id === 'grammar' ? 'grammar' : resource.kind,resource.focus); }
    else {
      if (result.language && result.language !== state.data.profile.language && !await switchLanguage(result.language)) return true;
      navigate(result.route);
      if (result.type === 'lesson') { const saved = await api(`/api/activity?id=${encodeURIComponent(result.id)}&language=${encodeURIComponent(result.language)}`); state.data.activity = saved.activity; state.practiceKind = saved.activity.kind; render(); }
      if (result.type === 'word') { const search = document.querySelector('#word-search'); if (search) { search.value = result.title; search.dispatchEvent(new Event('input',{ bubbles:true })); } }
    }
  }
  else if (action === 'new-translation-conversation') { state.toolConversationId = null; state.toolResult = null; state.toolDraft = { ...state.toolDraft,text:'',learn:false }; toast('The next turn will start a new conversation.'); render(); }
  else if (action === 'open-tool-practice') {
    const result = currentToolResult(); if (!result?.practiceActivityId) return true;
    if (state.data.profile.language !== result.targetLanguage && !await switchLanguage(result.targetLanguage)) return true;
    const saved = await api(`/api/activity?id=${encodeURIComponent(result.practiceActivityId)}&language=${encodeURIComponent(result.targetLanguage)}`);
    state.data.activity = saved.activity; state.practiceKind = saved.activity.kind; navigate('practice');
  }
  else if (action === 'tool-skill-practice') {
    if (!authorize()) return true;
    const language = target.dataset.language || state.data.profile.language;
    if (language !== state.data.profile.language) {
      if (!state.data.profiles.some(profile => profile.language === language)) await api('/api/profiles',{ ...state.data.profile,language,accent:languageMap[language].locale,level:'A1',goal:`Practice ${language} communication.` });
      if (!await switchLanguage(language)) return true;
    }
    await generate(target.dataset.kind,target.dataset.focus);
  }
  else if (action === 'listen-tool-result') { const result = currentToolResult(); if (result) speak(result.text,result.targetLanguage); }
  else if (action === 'stop-voice') speechSynthesis.cancel();
  else if (action === 'copy-tool-result') { if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable. Select and copy the result text.'); await navigator.clipboard.writeText(currentToolResult()?.text || ''); toast('Copied to clipboard.'); }
  else if (action === 'download-tool-result') {
    const result = currentToolResult(); if (!result) return true;
    const url = URL.createObjectURL(new Blob([result.text],{ type:'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = `translation-${result.targetLanguage}.txt`; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  }
  else if (action === 'record-tool') {
    const id = state.selectedTool || routeTools[state.route];
    if (!authorizeTool(id) || !state.status.speech.configured) { if (!state.demo) showSetup(); return true; }
    if (state.recordingPending || state.busy) return true;
    if (state.recording) await stopRecording();
    else {
      state.recordMode = 'tool'; state.toolAudioBase64 = null; state.recordingPending = true;
      const form = document.querySelector('#language-tool-form'); if (form) state.toolDraft = toolFormFields(form);
      try { await recorder.start(seconds => { const label = document.querySelector('#record-time'); if (label) label.textContent = `0:${String(seconds).padStart(2,'0')}`; if (seconds >= 60 && state.recording) stopRecording(); }); state.recording = true; }
      finally { state.recordingPending = false; render(); }
    }
  }
  else if (action === 'open-camera') {
    if (state.demo) { showAuth(); return true; }
    if (state.cameraPending || state.cameraActive || state.busy || state.uploadPending || state.imageOcr.progress) return true;
    const ocr = state.imageOcr;
    if (!navigator.mediaDevices?.getUserMedia) {
      ocr.error = 'Camera capture needs HTTPS or localhost and a browser with camera access.';
      render();
      return true;
    }
    const form = document.querySelector('#language-tool-form'); if (form) state.toolDraft = toolFormFields(form);
    ocr.error = '';
    state.cameraPending = true;
    render();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      if (ocr !== state.imageOcr) {
        stream.getTracks().forEach(track => track.stop());
        return true;
      }
      cameraStream = stream;
      state.cameraActive = true;
    } catch (error) {
      if (ocr === state.imageOcr) {
        ocr.error = error.name === 'NotAllowedError' || error.name === 'SecurityError'
          ? 'Camera access was denied. Allow camera access in your browser or upload an image.'
          : 'The camera could not be opened. Check your camera or upload an image.';
      }
    }
    finally { state.cameraPending = false; render(); }
  }
  else if (action === 'capture-camera') {
    if (state.uploadPending || state.busy || state.imageOcr.progress) return true;
    const ocr = state.imageOcr;
    const video = document.querySelector('#camera-feed');
    if (!video?.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      ocr.error = 'Wait for the camera preview before taking a photo.';
      document.querySelector('#ocr-error').textContent = ocr.error;
      return true;
    }
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    state.uploadPending = true;
    try {
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (state.imageOcr !== ocr) return true;
      if (!image) throw new Error('The camera image could not be captured. Try again.');
      await setImageUpload(new File([image], 'camera-capture.png', { type: 'image/png' }));
    } catch (error) {
      if (state.imageOcr === ocr) ocr.error = error.message;
    } finally {
      canvas.width = canvas.height = 0;
      state.uploadPending = false;
      closeCamera();
      render();
    }
  }
  else if (action === 'close-camera') { closeCamera(); render(); }
  else if (action === 'extract-image-text') await extractImageText();
  else if (action === 'cancel-image-ocr') imageOcrJob?.abort();
  else if (action === 'extract-pdf') await extractPdfText();
  else if (action === 'cancel-pdf') pdfJob?.abort();
  else if (action === 'inspect-pdf' && state.toolUpload?.pdf && !state.toolUpload.progress) await inspectPdfUpload(state.toolUpload);
  else return false;
  return true;
}
function toolFormFields(form) {
  const fields = Object.fromEntries(new FormData(form));
  fields.learn = form.elements.learn?.checked || false; fields.isHTML = form.elements.isHTML?.checked || false;
  if (!fields.sourceLanguage) fields.sourceLanguage = fields.targetLanguage;
  return fields;
}
let historyPanel;
function showHistory(kind) {
  historyPanel = { kind, rows: [], query: '', favourites: false, version: 0 };
  const translations = kind === 'translations';
  openModal(`${modalHeader(translations ? 'Translation history' : 'Notifications', translations ? 'Search, reopen, or favourite a translation.' : 'Updates from your learning activities.')}
    ${translations ? '<form id="translation-history-form" class="history-controls"><input type="search" maxlength="120" name="q" aria-label="Search translations" placeholder="Search translations" data-initial-focus><label class="checkbox-label"><input name="favourites" type="checkbox">Favourites</label><button class="btn btn-light">Search</button></form>' : ''}
    <div id="history-items" aria-live="polite"></div>`);
  loadHistory().catch(error => toast(error.message));
}
async function loadHistory(offset = 0) {
  const panel = historyPanel;
  const version = ++panel.version;
  const container = document.querySelector('#history-items');
  if (!container) return;
  if (!offset) container.innerHTML = `<p class="empty-inline" role="status"><span class="spinner" aria-hidden="true"></span>Loading ${panel.kind}…</p>`;
  else { const more = container.querySelector('[data-action=history-more]'); if (more) more.disabled = true; }
  const translations = panel.kind === 'translations';
  try {
    const query = new URLSearchParams({ offset, q: panel.query, favourites: panel.favourites });
    const data = await api(`/api/${panel.kind}?${query}`);
    if (historyPanel !== panel || version !== panel.version || !container.isConnected) return;
    panel.rows = [...(offset ? panel.rows : []), ...data[panel.kind]];
    container.innerHTML = panel.rows.length ? `<ul class="history-list">${panel.rows.map(row => {
      const date = new Date(row.createdAt).toLocaleString();
      const id = e(row.id);
      if (!translations) return `<li><strong>${e(row.title)}</strong><p class="small muted">${e(date)}</p>${row.readAt ? '' : `<button class="btn btn-ghost" data-action="read-notification" data-id="${id}">Mark as read</button>`}</li>`;
      const source = row.result.sourceLanguage === 'Auto' ? row.result.detectedLanguage || 'Auto' : row.result.sourceLanguage;
      return `<li><button class="history-select" data-action="history-select" data-id="${id}"><strong dir="auto">${e(row.result.text.slice(0, 180))}</strong><span class="small muted">${e(source)} → ${e(row.result.targetLanguage)} · ${e(date)}</span></button>
        <button class="btn btn-ghost" data-action="favourite-translation" data-id="${id}">${row.favourite ? 'Remove favourite' : 'Favourite'}</button></li>`;
    }).join('')}</ul>` + (data.nextOffset !== null ? `<button class="btn btn-light" data-action="history-more" data-offset="${data.nextOffset}">Load more</button>` : '')
      : `<p class="empty-inline">${translations ? panel.query || panel.favourites ? 'No translations match these filters.' : 'Your saved translations will appear here.' : 'You have no notifications yet.'}</p>`;
  } catch (error) {
    if (version === panel.version && container.isConnected) container.innerHTML = `<p class="form-error" role="alert">${e(error.message)}</p><button class="btn btn-light" data-action="history-more" data-offset="${offset}">Retry</button>`;
  }
}
document.addEventListener('submit', event => {
  if (event.target.id !== 'translation-history-form') return;
  event.preventDefault();
  historyPanel.query = event.target.elements.q.value.trim();
  historyPanel.favourites = event.target.elements.favourites.checked;
  loadHistory().catch(error => toast(error.message));
});
modal.addEventListener('close', () => { historyPanel = null; });

let searchVersion = 0;
function showSearch() {
  openModal(`${modalHeader('Find your next step.','Search tools and saved work, or describe what you’d like to do.')}` +
    `<form id="command-form" class="search-field">${icon('search')}<input id="universal-search" maxlength="120" placeholder="Try saved words or help me practise English…" aria-label="Search or ask LinguaGuide" data-initial-focus required><button class="btn btn-light" type="submit">Ask LinguaGuide</button></form><div class="search-results" id="search-results"></div>`);
  if (document.querySelector('#universal-search')) updateSearch('');
}
document.addEventListener('submit', event => {
  if (event.target.id !== 'command-form') return;
  event.preventDefault();
  const command = document.querySelector('#universal-search').value.trim();
  if (!command) return;
  modal.close();
  guide.ask(command).catch(error => toast(error.message));
});
async function updateSearch(query) {
  const version = ++searchVersion; const q = query.trim().toLowerCase();
  const pages = Object.entries(routes).filter(([,entry]) => entry[1].toLowerCase().includes(q)).map(([route,entry]) => ({ type:'page',id:route,route,title:entry[1],description:'Open this page' }));
  let results = [...toolCatalog.filter(tool => `${tool.name} ${tool.description}`.toLowerCase().includes(q)).map(tool => ({ type:'tool',id:tool.id,route:'tools',title:tool.name,description:tool.description })),
    ...learningResources.filter(resource => `${resource.title} ${resource.tags.join(' ')}`.toLowerCase().includes(q)).map(resource => ({ type:'resource',id:resource.id,route:'practice',title:resource.title,description:resource.description })),...pages];
  if (!state.demo && q) {
    try { const saved = await api(`/api/search?q=${encodeURIComponent(q)}`); results = [...saved.results,...pages]; }
    catch { /* Local tool and page results remain available if the search request fails. */ }
  }
  if (version !== searchVersion || !document.querySelector('#search-results')) return;
  state.searchResults = results.slice(0,q ? 40 : 8);
  document.querySelector('#search-results').innerHTML = state.searchResults.length ? state.searchResults.map((result,index) => `<button class="search-result" data-action="search-result" data-index="${index}"><strong>${e(result.title)}</strong><span>${e(result.description)}</span></button>`).join('') : '<p class="small muted">No results yet. Try a tool name, learning topic, or saved word.</p>';
}
function showSetup() {
  openModal(`${modalHeader('Connect your language engine.', 'The server connects your agent team and language services.')}<p class="config-details"><strong>AI agents:</strong> ${state.status.ai.configured ? `Configured with ${e(state.status.ai.provider)} · ${e(state.status.ai.model)}` : 'Not configured'}<br><strong>Speech recognition:</strong> ${state.status.speech.configured ? e(state.status.speech.provider) : 'Not configured'}<br><strong>Optional Azure OCR fallback:</strong> ${state.status.ocr?.configured ? e(state.status.ocr.provider) : 'Not configured'}<br><strong>Translation:</strong> ${e(state.status.translation?.provider || 'llm')} · model and language coverage vary</p><p class="config-details">On the server, copy <code>.env.example</code> to <code>.env</code>, set your provider credentials and model, then restart the app.</p><pre class="config-code">AI_PROVIDER=openai-compatible
AI_MODEL=your-model-name
AI_API_KEY=your-server-api-key
AI_BASE_URL=https://api.openai.com/v1</pre><p class="config-details">Anthropic and other compatible providers are supported. For Anthropic, set <code>AI_PROVIDER=anthropic</code> and <code>AI_BASE_URL=https://api.anthropic.com/v1</code>. For Whisper transcription (such as Groq <code>whisper-large-v3-turbo</code>), set <code>SPEECH_PROVIDER=openai-compatible</code>, <code>SPEECH_BASE_URL</code>, <code>SPEECH_MODEL</code>, and <code>SPEECH_API_KEY</code>.</p><p class="config-details">Images and PDFs can be read in your browser. To enable the optional Azure OCR fallback, set <code>OCR_PROVIDER=azure-document-intelligence</code>, <code>OCR_BASE_URL</code>, and <code>OCR_API_KEY</code>. For Azure text translation, set <code>TRANSLATION_PROVIDER=azure</code>, <code>TRANSLATION_API_KEY</code>, and <code>TRANSLATION_REGION</code>.</p><p class="config-details">For measured pronunciation, configure Azure Speech and supported <code>SPEECH_PRONUNCIATION_LOCALES</code>. Short voice translation uses real transcription. Conversation translation is turn-based. Device text-to-speech works when your selected language has an installed voice.</p><p class="small muted">Keys stay on the server. Configuration badges confirm settings are present; provider connectivity and language support are checked when a real request runs.</p>`);
}

document.addEventListener('click', async event => {
  if (event.composedPath().includes(guide.root)) return;
  const routeButton = event.target.closest('[data-route]');
  if (routeButton && !routeButton.disabled) { event.preventDefault(); navigate(routeButton.dataset.route); return; }
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) return;
  const action = target.dataset.action;
  try {
    if (action === 'retry-dashboard') {
      if (await refresh()) { render(); focusPage(); }
      return;
    }
    if (action === 'logout') { await signOut(); return; }
    if (!state.data) return;
    if (['language-picker','add-language','translation-preferences','switch-language','toggle-theme','open-tool','all-tools','tool-category','open-path','learning-resource','search','translation-history','notifications','history-more','history-select','favourite-translation','read-notification','share-translation','search-result','new-translation-conversation','open-tool-practice','tool-skill-practice','listen-tool-result','stop-voice','copy-tool-result','download-tool-result','record-tool','open-camera','capture-camera','close-camera','extract-image-text','cancel-image-ocr','inspect-pdf','extract-pdf','cancel-pdf'].includes(action)) {
      await handleEcosystemAction(action,target); return;
    }
    if (action === 'close-modal') modal.close();
    else if (action === 'auth') showAuth();
    else if (action === 'sign-in') showAuth('login');
    else if (action === 'auth-mode') showAuth(target.dataset.mode);
    else if (action === 'password-visibility') {
      const password = target.form.elements.password;
      const show = password.type === 'password';
      password.type = show ? 'text' : 'password';
      target.textContent = show ? 'Hide' : 'Show';
      target.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }
    else if (action === 'settings') showSettings();
    else if (action === 'setup') showSetup();
    else if (action === 'menu') toggleMobileNavigation();
    else if (action === 'skip-content') { event.preventDefault(); app.querySelector('#page-title').focus(); }
    else if (action === 'team') navigate('agents');
    else if (action === 'practice') navigate('practice');
    else if (action === 'vocabulary') navigate('vocabulary');
    else if (action === 'start-conversation') { if (authorize()) navigate('conversation'); }
    else if (action === 'dismiss-error') { state.error = null; render(); }
    else if (action === 'practice-tab') {
      if (state.recording || state.recordingPending) { toast('Stop your recording first.'); return; }
      state.practiceKind = target.dataset.kind; state.result = null; state.audioBase64 = null; resetTimer(); render();
    }
    else if (action === 'generate') await generate(target.dataset.kind, target.dataset.focus);
    else if (action === 'build-plan') { if (authorize()) { navigate('path'); await runWorkflow('plan'); } }
    else if (action === 'analyze-progress') await runWorkflow('progress');
    else if (action === 'recommended') {
      const rec = state.data.analytics?.recommendation || state.data.insights?.recommendation;
      if (rec?.activityId) {
        const { activity } = await api(`/api/activity?id=${encodeURIComponent(rec.activityId)}`);
        if (navigate('practice')) { state.data.activity = activity; state.practiceKind = activity.kind; render(); }
      } else if (rec?.kind === 'vocabulary') navigate('vocabulary');
      else if (rec) await generate(rec.kind, rec.focus || rec.reason);
    }
    else if (action === 'reveal') {
      state.flashRevealed = true; render();
      app.querySelector('.flashcard .translation')?.focus();
    }
    else if (action === 'review') {
      const result = await runWorkflow('review', { wordId: target.dataset.word, rating: target.dataset.rating, durationSeconds: elapsed() });
      if (result) toast(`Saved. Next review: ${new Date(result.nextReviewAt).toLocaleString()}.`);
    }
    else if (action === 'listen-activity') speak(state.data.activity.content.listeningText, state.data.profile.language);
    else if (action === 'record') {
      if (state.recordingPending) return;
      if (!authorize(true)) return;
      if (!state.recording) {
        state.recordMode = 'learning';
        state.audioBase64 = null;
        state.recordingPending = true;
        try {
          await recorder.start(seconds => {
            const label = document.querySelector('#record-time'); if (label) label.textContent = `0:${String(seconds).padStart(2, '0')}`;
            if (seconds >= 60 && state.recording) stopRecording();
          });
        } finally { state.recordingPending = false; }
        state.recording = true; render();
      } else await stopRecording();
    }
    else if (action === 'analyze-speech' && state.audioBase64) {
      await runWorkflow('speaking', { activityId: state.data.activity.id, audioBase64: state.audioBase64 }); state.audioBase64 = null;
    }
  } catch (error) { toast(error.message); }
});

async function stopRecording() {
  state.recording = false;
  try {
    const audio = await recorder.stop();
    if (state.recordMode === 'tool') { state.toolAudioBase64 = audio; toast('Recording ready. Submit it to recognize or translate your speech.'); }
    else { state.audioBase64 = audio; toast('Recording ready. Select “Analyze my speaking” for feedback.'); }
  }
  catch (error) { state.audioBase64 = null; state.toolAudioBase64 = null; toast(error.message); }
  render();
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['auth-form', 'settings-form', 'chat-form', 'generate-form', 'activity-form'].includes(form.id)) return;
  event.preventDefault();
  const fields = Object.fromEntries(new FormData(form));
  if (['auth-form', 'settings-form'].includes(form.id)) {
    if (state.busy || !state.data) return;
    const isAuth = form.id === 'auth-form';
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    if (isAuth) setAuthPending(form, true);
    else submit.disabled = true;
    const formError = form.querySelector('#form-error'); formError.textContent = '';
    const changingLanguage = !isAuth && fields.language !== state.data.profile.language;
    if (changingLanguage) { resetPrivateState(); showDashboardLoading(); }
    try {
      if (fields.dailyMinutes) fields.dailyMinutes = Number(fields.dailyMinutes);
      const endpoint = form.id === 'settings-form' ? '/api/profile' : `/api/auth/${form.dataset.mode}`;
      await api(endpoint, fields);
      modal.close();
      if (isAuth) { resetPrivateState(); showDashboardLoading(); }
      if (!await refresh()) return;
      state.result = null; state.completedActivityId = null; state.audioBase64 = null; navigate('dashboard');
      toast(!isAuth ? 'Your learning preferences are saved.' : form.dataset.mode === 'login' ? 'You’re signed in.' : 'Your account is ready.');
    } catch (error) {
      if (changingLanguage) {
        if (await refresh()) render();
        else modal.close();
      }
      if (isAuth) {
        setAuthPending(form, false);
        const field = { INVALID_EMAIL: 'email', ACCOUNT_EXISTS: 'email', INVALID_PASSWORD: 'password' }[error.code];
        if (field) {
          authFieldError(form.elements[field], error.message);
          form.elements[field].focus();
          return;
        }
      } else submit.disabled = false;
      formError.textContent = error.message;
    }
    return;
  }
  if (form.id === 'chat-form') { state.draft = fields.message; await runWorkflow('conversation', { message: fields.message, durationSeconds: elapsed() }); }
  if (form.id === 'generate-form') await generate(state.practiceKind, fields.focus);
  if (form.id === 'activity-form') {
    const activity = state.data.activity;
    if (!activity) return;
    state.activityAnswers = activity.content.questions.map((_, i) => Number(fields[`q${i}`]));
    state.writingDraft = fields.text || '';
    await runWorkflow('assessActivity', { activityId: activity.id, answers: state.activityAnswers, text: state.writingDraft, durationSeconds: elapsed() });
  }
});
modal.addEventListener('invalid', event => {
  const field = event.target;
  if (field.form?.id === 'auth-form') authFieldError(field, field.validationMessage);
}, true);
modal.addEventListener('input', event => {
  const field = event.target;
  if (field.form?.id === 'auth-form') {
    authFieldError(field);
    field.form.querySelector('#form-error').textContent = '';
  }
});
document.addEventListener('input', event => {
  if (event.target.name === 'message') state.draft = event.target.value;
  if (event.target.id === 'word-search') {
    const query = event.target.value.trim().toLowerCase();
    const rows = [...document.querySelectorAll('[data-word-search]')];
    rows.forEach(row => { row.hidden = !row.dataset.wordSearch.includes(query); });
    const empty = document.querySelector('#vocabulary-empty');
    empty.textContent = query ? 'No saved words match your search.' : 'Saved words will appear here.';
    empty.hidden = rows.some(row => !row.hidden);
  }
  if (event.target.id === 'universal-search') updateSearch(event.target.value);
  if (event.target.id === 'transcript-editor') { const result = currentToolResult(); if (result) result.text = event.target.value; }
  if (event.target.id === 'image-extracted-text' && state.toolUpload?.image) state.toolUpload.extractedText = event.target.value;
  if (state.toolUpload?.pdf) {
    const field = { 'pdf-extracted-text': 'extractedText', 'pdf-first-page': 'firstPage', 'pdf-last-page': 'lastPage',
      'pdf-ocr-language': 'language', 'pdf-ocr-additional-language': 'additionalLanguage' }[event.target.id];
    if (field) state.toolUpload[field] = event.target.value;
  }
  if (event.target.closest('#language-tool-form')) {
    const form = event.target.closest('form');
    state.toolDraft = toolFormFields(form);
    form.querySelector('#tool-form-feedback').textContent = '';
  }
});
document.addEventListener('keydown',event => {
  if (event.key === 'Escape' && state.mobileOpen && !modal.open) {
    event.preventDefault();
    toggleMobileNavigation();
  }
  if (state.data && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); showSearch(); }
});
document.addEventListener('change',async event => {
  try {
    if (event.target.id === 'language') {
      const accent = document.querySelector('#accent'); const variants = languageMap[event.target.value]?.variants || [];
      if (accent) accent.innerHTML = variants.map(locale => `<option>${e(locale)}</option>`).join('');
    }
    if (event.target.id === 'tool-source' || event.target.id === 'tool-target') {
      state.toolDraft = toolFormFields(document.querySelector('#language-tool-form'));
      if (state.selectedTool === 'transliterate') { state.toolDraft.fromScript = languageMap[state.toolDraft.sourceLanguage]?.scripts[0]; state.toolDraft.toScript = 'Latn'; }
      state.toolConversationId = null; state.toolResult = null; render();
    }
    if (event.target.id === 'ocr-method') {
      state.imageOcr.method = event.target.value === 'azure' && state.status.ocr?.configured ? 'azure' : 'browser';
      state.imageOcr.error = '';
      state.imageOcr.notice = '';
      render();
    }
    if (event.target.id === 'ocr-language') state.imageOcr.language = event.target.value;
    if (event.target.id === 'ocr-additional-language') state.imageOcr.additionalLanguage = event.target.value;
    if (event.target.id === 'pdf-method' && state.toolUpload?.pdf) {
      state.toolUpload.method = event.target.value === 'azure' && state.status.ocr?.configured ? 'azure' : 'browser';
      render();
    }
    if (event.target.id === 'tool-file') {
      const file = event.target.files[0]; if (!file) return;
      const form = document.querySelector('#language-tool-form');
      state.toolDraft = toolFormFields(form);
      if (form.dataset.tool === 'documents' && (/\.pdf$/i.test(file.name) || file.type === 'application/pdf')) {
        await selectPdf(file);
        return;
      }
      state.uploadPending = true;
      if (['image-translate', 'camera-translate'].includes(form.dataset.tool)) {
        closeCamera();
        await setImageUpload(file);
      } else {
        if (file.size > 8_000_000) throw new Error('Choose a file up to 8 MB.');
        if (state.toolUpload?.pdf) clearToolUpload();
        const fileBase64 = await encodeBase64(file);
        const mime = /\.png$/i.test(file.name) ? 'image/png' : /\.jpe?g$/i.test(file.name) ? 'image/jpeg' : null;
        state.toolUpload = { filename: file.name, fileBase64, preview: mime ? `data:${mime};base64,${fileBase64}` : null };
      }
      state.uploadPending = false; render();
    }
  } catch (error) { state.uploadPending = false; toast(error.message); }
});
document.addEventListener('submit',async event => {
  const form = event.target;
  if (!['language-tool-form','add-language-form','translation-preferences-form'].includes(form.id)) return;
  event.preventDefault();
  if (state.busy || state.uploadPending || state.recording || state.recordingPending || state.imageOcr.progress || state.toolUpload?.progress) return;
  if (form.id === 'language-tool-form') {
    const feedback = form.querySelector('#tool-form-feedback');
    feedback.textContent = '';
    try {
      const fields = toolFormFields(form); const tool = form.dataset.tool; state.toolDraft = fields;
      if (tool === 'tts') { if (!fields.text?.trim()) throw new Error('Type a phrase to hear it spoken.'); speak(fields.text,fields.targetLanguage); return; }
      const definition = toolCatalog.find(item => item.id === tool);
      const upload = state.toolUpload;
      if (!authorizeTool(tool, upload || {})) return;
      if (['image','document'].includes(definition.input) && !upload) throw new Error('Choose or capture a file first.');
      if (definition.input === 'audio' && !state.toolAudioBase64) throw new Error('Record a phrase first.');
      if (definition.input === 'turn' && !fields.text?.trim() && !state.toolAudioBase64) throw new Error('Type or record a conversation turn.');
      const payload = { ...fields,tool,
        ...(state.toolAudioBase64 ? { audioBase64:state.toolAudioBase64 } : {}),durationSeconds:elapsed() };
      const pdf = definition.input === 'document' && upload?.pdf;
      if (definition.input === 'image' || pdf) {
        if (pdf && !upload.validated) throw new Error('Choose a valid PDF file first.');
        if (!pdf && !upload.image) throw new Error('Choose or capture a PNG or JPEG image first.');
        payload.filename = upload.filename;
        if ((pdf ? upload.method : state.imageOcr.method) === 'azure') {
          if (!state.status.ocr?.configured) throw new Error('Azure OCR is unavailable. Select browser OCR to extract text.');
          state.uploadPending = true;
          try { payload.fileBase64 = await encodeBase64(pdf || upload.image); }
          finally { state.uploadPending = false; }
          if (state.toolUpload !== upload) return;
        } else {
          const text = form.querySelector(pdf ? '#pdf-extracted-text' : '#image-extracted-text')?.value.trim();
          if (!text) throw new Error('Extract and review the text before translating.');
          if (text.length > maxExtractedTextLength) throw new Error('Shorten the text to 24,000 characters before translating.');
          payload.extractedText = text;
        }
      } else if (definition.input === 'document') {
        payload.filename = upload.filename;
        payload.fileBase64 = upload.fileBase64;
      }
      if (tool === 'live-conversation') {
        payload.conversationId = state.toolConversationId;
        if (fields.speaker === 'B') { payload.sourceLanguage = fields.targetLanguage; payload.targetLanguage = fields.sourceLanguage; }
      }
      closeCamera();
      const result = await runWorkflow('tool',payload);
      if (result) {
        state.toolAudioBase64 = null; clearToolUpload(); render();
        if (document.activeElement === document.body) app.querySelector('#tool-output-title')?.focus();
      }
    } catch (error) { feedback.textContent = error.message; }
    return;
  }
  if (state.demo) { showAuth(); return; }
  const submit = form.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const fields = Object.fromEntries(new FormData(form));
    if (form.id === 'add-language-form') {
      fields.dailyMinutes = Number(fields.dailyMinutes); await api('/api/profiles',fields);
      if (form.elements.activate.checked) {
        if (await switchLanguage(fields.language)) toast('Your language profile is saved.');
        return;
      }
    } else {
      fields.learnFromTools = form.elements.learnFromTools.checked; await api('/api/preferences',fields);
      localStorage.setItem('lingua-theme',fields.theme); state.toolDraft = null;
    }
    modal.close();
    if (await refresh()) { render(); toast('Your preferences are saved.'); }
  } catch (error) { form.querySelector('#form-error').textContent = error.message; submit.disabled = false; }
});
modal.addEventListener('cancel', event => {
  if (modal.querySelector('#auth-form[aria-busy="true"]')) event.preventDefault();
});
modal.addEventListener('click', event => {
  if (event.target !== modal || modal.querySelector('#auth-form[aria-busy="true"]')) return;
  const { left, right, top, bottom } = modal.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) modal.close();
});
window.addEventListener('beforeunload', event => { if (state.recording || state.recordingPending || state.busy || state.cameraActive) { event.preventDefault(); event.returnValue = ''; } });
window.addEventListener('pagehide', () => {
  if (state.toolUpload?.image || state.toolUpload?.pdf) clearToolUpload();
  closeCamera();
});
window.addEventListener('pageshow', event => { if (event.persisted) render(); });

if (await refresh()) render();
