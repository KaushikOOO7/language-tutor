import { escapeHTML as e } from './html.js';
import { icon } from './icons.js';
import { toolCatalog, learningResources, routeTools, routeFor, translationTools } from './catalog.js';
import { languageCatalog, languageMap, scriptNames } from './languages.js';
import { defaultOcrLanguage, maxExtractedTextLength, ocrLanguages } from './image-ocr.js';
import { pdfLimits } from './pdf-extraction.js';

const btn = (label, action, data = '', cls = 'btn btn-light', disabled = false) => `<button type="button" class="${cls}" data-action="${action}" ${data} ${disabled ? 'disabled' : ''}>${label}</button>`;
const options = (items, selected) => items.map(([value,label]) => `<option value="${e(value)}" ${value === selected ? 'selected' : ''}>${e(label)}</option>`).join('');
export function languageOptions(selected, auto = false) {
  return `${auto ? `<option value="Auto" ${selected === 'Auto' ? 'selected' : ''}>Detect language</option>` : ''}${options(languageCatalog.map(item => [item.name, `${item.name} · ${item.native}`]),selected)}`;
}
export { routeTools, routeFor };
function capability(state, tool) {
  if (tool.id === 'tts') return 'Installed device voice';
  const missing = tool.needs.filter(need => !state.status[need]?.configured);
  return missing.length ? `Needs ${missing.map(need => ({ ai:'AI', speech:'speech', ocr:'OCR', translation:'translation' })[need]).join(' + ')} setup` : 'Service settings configured';
}
export function toolsHome(state) {
  if (state.selectedTool) return toolWorkspace(state);
  return `<div class="page-heading"><div><h1>Language Tools</h1><p>Find a tool for translating, writing, understanding, or speaking.</p></div></div><div class="tool-categories" role="group" aria-label="Filter language tools">${['All','Translate','Communicate','Write','Understand','Speak & listen'].map(category => btn(e(category),'tool-category',`data-category="${e(category)}" aria-pressed="${(state.toolCategory || 'All') === category}"`,`tab ${state.toolCategory === category || (!state.toolCategory && category === 'All') ? 'active' : ''}`)).join('')}</div><div class="tool-grid">${toolCatalog.filter(tool => !state.toolCategory || state.toolCategory === 'All' || tool.category === state.toolCategory).map(tool => `<article class="card tool-card"><span class="tutor-avatar">${icon(tool.icon)}</span><h2>${e(tool.name)}</h2><p>${e(tool.description)}</p><div class="tool-card-bottom"><span class="small muted">${e(capability(state,tool))}</span>${btn(icon('arrow'),'open-tool',`data-tool="${tool.id}" aria-label="Open ${e(tool.name)}"`,'tile-open')}</div></article>`).join('')}</div>`;
}
export function learningCollection(state) {
  return `<section class="learning-collection"><div class="section-top"><h2>Choose a direction</h2><div class="row-actions">${btn('My learning path','open-path','','btn btn-ghost')}${btn('My AI team','team','','btn btn-ghost')}</div></div><div class="resource-grid">${learningResources.slice(0,6).map(resource => `<button class="card resource-card" data-action="learning-resource" data-resource="${resource.id}" ${state.busy ? 'disabled' : ''}>${icon(({ lesson:'book',quiz:'target',conversation:'chat',writing:'pen',reading:'book' })[resource.kind])}<strong>${e(resource.title)}</strong><span>${e(resource.description)}</span></button>`).join('')}</div><details class="extra-resources"><summary>More ways to practice: culture, pronunciation, reading, and listening</summary><div class="resource-grid">${learningResources.slice(6).map(resource => `<button class="card resource-card" data-action="learning-resource" data-resource="${resource.id}">${icon('spark')}<strong>${e(resource.title)}</strong><span>${e(resource.description)}</span></button>`).join('')}</div></details></section>`;
}
export function quickTools(state) {
  return `<div class="quick-tools">${[['translate','globe','Text translation'],['writing','pen','Writing assistant'],['dictionary','book','Dictionary'],['voice-translate','mic','Voice translation']].map(([tool,symbol,label]) => `<button data-action="open-tool" data-tool="${tool}" ${state.busy ? 'disabled' : ''}>${icon(symbol)}<span>${label}</span>${icon('arrow')}</button>`).join('')}</div>`;
}
function toolModes(route) {
  return ({ translate:['translate','voice-translate','camera-translate','image-translate','live-conversation','web-translate'], writing:['writing','paraphrase','summarize'],
    grammar:['grammar-check'], dictionary:['dictionary'], documents:['documents'], speaking:['pronunciation','voice-translate'], listening:['tts','stt'] })[route] || [];
}
function uploadField(file, image, disabled) {
  return `<label class="upload-zone" for="tool-file">${icon(image ? 'image' : 'document')}<strong>${file ? e(file.filename) : image ? 'Choose an image' : 'Choose a document'}</strong>
    <span>${image ? 'PNG or JPEG' : 'PDF, DOCX, TXT, Markdown, CSV, HTML'} · up to 8 MB</span>
    <input id="tool-file" type="file" accept="${image ? 'image/png,image/jpeg' : '.pdf,.docx,.txt,.md,.csv,.html,.htm'}" ${disabled ? 'disabled' : ''}>
  </label>${file?.preview ? `<img class="upload-preview" src="${e(file.preview)}" alt="${file.pdf ? 'Preview of PDF page 1' : 'Your selected image'}">` : ''}`;
}
function ocrLanguageFields(prefix, settings, source, nativeLanguage, disabled) {
  const languageChoices = Object.entries(ocrLanguages).map(([name, code]) => [code, name]);
  const primary = settings.language || defaultOcrLanguage(source, nativeLanguage);
  return `<div class="form-grid">
    <div class="form-field"><label for="${prefix}-language">OCR language</label><select id="${prefix}-language" ${disabled}>${options(languageChoices, primary)}</select></div>
    <div class="form-field"><label for="${prefix}-additional-language">Second OCR language</label><select id="${prefix}-additional-language" ${disabled}>
      ${options([['','None'], ...languageChoices], settings.additionalLanguage || '')}</select></div>
  </div>${source !== 'Auto' && !Object.hasOwn(ocrLanguages, source)
    ? `<p class="feature-note" id="${prefix}-language-note">Browser OCR has no model for ${e(source)}. Choose a supported language for OCR.</p>` : ''}`;
}
function imageOcrFields(state, tool, source, azure) {
  const { imageOcr: ocr, toolUpload: file } = state;
  const busy = state.busy || state.uploadPending || state.cameraPending || Boolean(ocr.progress);
  const disabled = busy ? 'disabled' : '';
  return `${uploadField(file?.image ? file : null, true, busy)}
    ${tool.id === 'camera-translate' ? `<div class="camera-controls">
      ${btn(`${icon('camera')}Open camera`, 'open-camera', '', 'btn btn-light', busy || state.cameraActive)}
      ${state.cameraPending ? '<p class="feature-note" role="status">Requesting camera access…</p>' : ''}
      ${state.cameraActive ? `${btn('Capture image', 'capture-camera', '', 'btn btn-light', busy)}
        <video id="camera-feed" autoplay muted playsinline aria-label="Camera preview"></video>${btn('Close camera', 'close-camera', '', 'btn btn-ghost')}` : ''}
    </div>` : ''}
    <div class="ocr-controls">
      ${state.status.ocr?.configured ? `<div class="form-field"><label for="ocr-method">Text extraction</label>
        <select id="ocr-method" ${disabled}>${options([['browser','In this browser'], ['azure','Azure OCR (uploads the image)']], azure ? 'azure' : 'browser')}</select></div>` : ''}
      ${azure ? '<p class="feature-note">This option uploads the image to Azure Document Intelligence.</p>' : `
        <p class="feature-note">Image text is read in this browser. Only the reviewed text is sent for translation.</p>
        ${ocrLanguageFields('ocr', ocr, source, state.data.profile.nativeLanguage, disabled)}
        ${ocr.progress ? `<div class="ocr-progress">
          <span id="ocr-progress-label" class="small muted" role="status">${e(ocr.progress.label)}</span>
          <progress id="ocr-progress" max="1" aria-label="Image OCR progress" ${Number.isFinite(ocr.progress.value) ? `value="${ocr.progress.value}"` : ''}></progress>
          ${btn('Cancel extraction', 'cancel-image-ocr', '', 'btn btn-ghost')}
        </div>` : btn(file?.extractedText === undefined ? 'Extract text' : 'Extract again', 'extract-image-text', '', 'btn btn-light', busy || !file?.image)}
        ${ocr.notice ? `<p class="small muted" role="status">${e(ocr.notice)}</p>` : ''}
        ${file?.extractedText === undefined ? '' : `<div class="form-field"><label for="image-extracted-text">Review extracted text</label>
          <textarea id="image-extracted-text" dir="auto" rows="5" maxlength="${maxExtractedTextLength}" required ${disabled}>${e(file.extractedText)}</textarea></div>`}`}
      <p class="form-error" id="ocr-error" role="alert">${e(ocr.error || '')}</p>
    </div>`;
}
const pageRange = (start, end) => start === end ? String(start) : `${start}–${end}`;
function hasPartialPdf(result) {
  return Boolean(result && (result.start > 1 || result.end < result.totalPages || result.stopped
    || result.pages.some(page => page.status === 'failed')));
}
function pdfCoverage(result) {
  if (!result) return '';
  const pageNumbers = status => result.pages.filter(page => page.status === status).map(page => page.number).join(', ');
  const omitted = [];
  if (result.start > 1) omitted.push(pageRange(1, result.start - 1));
  if (result.start + result.pages.length <= result.end) omitted.push(pageRange(result.start + result.pages.length, result.end));
  if (result.end < result.totalPages) omitted.push(pageRange(result.end + 1, result.totalPages));
  const details = result.pages.filter(page => page.detail);
  return `<div class="pdf-coverage" id="pdf-coverage" role="status">
    <strong>${hasPartialPdf(result) ? 'Partial extraction' : 'Extraction complete'} · Pages ${pageRange(result.start, result.end)} of ${result.totalPages}</strong>
    ${result.stopped ? `<p>${e(result.stopped)}</p>` : ''}
    ${pageNumbers('text') ? `<p>PDF text · pages ${pageNumbers('text')}</p>` : ''}
    ${pageNumbers('ocr') ? `<p>OCR text · pages ${pageNumbers('ocr')}</p>` : ''}
    ${pageNumbers('empty') ? `<p>No readable text · pages ${pageNumbers('empty')}</p>` : ''}
    ${pageNumbers('failed') ? `<p>Could not extract · pages ${pageNumbers('failed')}</p>` : ''}
    ${omitted.length ? `<p>Not included · pages ${omitted.join(', ')}</p>` : ''}
    ${details.map(page => `<p>Page ${page.number} · ${e(page.detail)}</p>`).join('')}
    ${result.text ? '' : '<p>There is no text to translate. Try a different page range or a clearer scan.</p>'}
  </div>`;
}
function pdfFields(state, file, source, azure) {
  if (!file?.pdf) return '<p class="feature-note">PDF text is extracted in your browser. DOCX and text files are read on the server. The translated download is plain text.</p>';
  const { progress } = file;
  const busy = state.busy || state.uploadPending || Boolean(progress);
  const disabled = busy ? 'disabled' : '';
  return `<div class="ocr-controls">
    <p class="small muted">${Math.max(1, Math.ceil(file.pdf.size / 1000)).toLocaleString()} KB${file.pageCount ? ` · ${file.pageCount} pages` : ''}${file.preview ? ' · Page 1 preview' : ''}</p>
    ${file.previewUnavailable ? '<p class="feature-note">The first-page preview is unavailable. You can still try extracting a page range.</p>' : ''}
    ${state.status.ocr?.configured && file.validated ? `<div class="form-field"><label for="pdf-method">Text extraction</label><select id="pdf-method" ${disabled}>
      ${options([['browser', 'In this browser'], ['azure', 'Azure OCR (uploads the PDF)']], azure ? 'azure' : 'browser')}</select></div>` : ''}
    ${azure ? '<p class="feature-note">This option uploads the original PDF to Azure Document Intelligence.</p>' : `
      ${file.pageCount ? `
        <p class="feature-note">Select up to ${pdfLimits.pages} pages. OCR runs on scans and uses the selected languages. Only reviewed text is sent for translation.</p>
        <div class="form-grid">
          <div class="form-field"><label for="pdf-first-page">First page</label><input id="pdf-first-page" type="number" min="1" max="${file.pageCount}" value="${e(file.firstPage)}" ${disabled}></div>
          <div class="form-field"><label for="pdf-last-page">Last page</label><input id="pdf-last-page" type="number" min="1" max="${file.pageCount}" value="${e(file.lastPage)}" ${disabled}></div>
        </div>
        ${file.pageCount > pdfLimits.pages ? `<p class="feature-note">This PDF has ${file.pageCount} pages. Choose a range of at most ${pdfLimits.pages} pages to continue.</p>` : ''}
        ${ocrLanguageFields('pdf-ocr', file, source, state.data.profile.nativeLanguage, disabled)}
      ` : ''}
      ${progress ? `<div class="ocr-progress">
        <span id="pdf-progress-label" class="small muted" role="status">${e(progress.page ? `Page ${progress.page} · ${progress.label}` : progress.label)}</span>
        <progress id="pdf-page-progress" max="1" aria-label="Current PDF page progress" ${Number.isFinite(progress.value) ? `value="${progress.value}"` : ''}></progress>
        <progress id="pdf-overall-progress" max="1" aria-label="Overall PDF extraction progress" value="${progress.completed / progress.total || 0}"></progress>
        ${btn('Cancel PDF processing', 'cancel-pdf', '', 'btn btn-ghost')}
      </div>` : file.pageCount
        ? btn(file.extraction ? 'Extract again' : 'Extract pages', 'extract-pdf', '', 'btn btn-light', busy)
        : btn('Retry opening PDF', 'inspect-pdf', '', 'btn btn-light', busy)}
      ${pdfCoverage(file.extraction)}
      ${file.extraction?.text ? `<div class="form-field"><label for="pdf-extracted-text">Review extracted PDF text</label>
        <textarea id="pdf-extracted-text" aria-describedby="pdf-coverage" dir="auto" rows="8" maxlength="${pdfLimits.text}" required ${disabled}>${e(file.extractedText)}</textarea></div>` : ''}
    `}
    <p id="pdf-error" class="form-error" role="alert">${e(file.error || '')}</p>
  </div>`;
}
export function toolWorkspace(state) {
  const id = state.selectedTool || routeTools[state.route] || 'translate';
  const tool = toolCatalog.find(tool => tool.id === id);
  const input = state.toolDraft || {};
  const target = input.targetLanguage || state.data.preferences?.translationTarget || state.data.profile.language;
  let source = input.sourceLanguage || state.data.preferences?.translationSource || 'Auto';
  if (['audio','turn','script'].includes(tool.input) && source === 'Auto') source = state.data.profile.nativeLanguage;
  const modes = toolModes(state.route);
  const audio = state.toolAudioBase64;
  const file = state.toolUpload;
  const result = (state.toolResult?.tool === id ? state.toolResult.toolResult : null)
    || (file?.image || file?.pdf ? null : state.data.toolHistory?.find(item => item.tool === id)?.result);
  const status = capability(state,tool);
  const translation = translationTools.includes(id);
  const ready = tool.needs.every(need => state.status[need]?.configured);
  const azureImage = tool.input === 'image' && state.imageOcr.method === 'azure' && state.status.ocr?.configured;
  const imageReady = tool.input !== 'image' || (file?.image && !state.cameraPending && !state.cameraActive
    && !state.imageOcr.progress && (azureImage || file.extractedText !== undefined));
  const azurePdf = file?.pdf && file.method === 'azure' && state.status.ocr?.configured;
  const pdfReady = !file?.pdf || (!file.progress && (azurePdf || Boolean(file.extraction?.text)));
  const record = (state.toolResult?.tool === id && state.toolResult.toolRecordId) || state.data.toolHistory?.find(item => item.tool === id)?.id;
  const actions = {
    tts: 'Play with device voice', stt: 'Transcribe recording', detect: 'Identify language',
    pronunciation: 'Show pronunciation guide', dictionary: 'Look up word',
    documents: !azurePdf && hasPartialPdf(file?.extraction) ? 'Translate extracted pages' : 'Translate document',
    'live-conversation': 'Translate this turn', 'grammar-check': 'Check grammar', writing: 'Improve text',
    paraphrase: 'Paraphrase text', summarize: 'Summarize text', transliterate: 'Convert script',
  };
  const inputTitle = ({
    word: 'Word or phrase', image: 'Source image', document: 'Source document', audio: 'Voice recording',
    turn: 'Conversation turn', web: 'Website or text',
  })[tool.input] || (translation ? 'Source text' : 'Text and settings');
  const emptyResult = ({
    word: 'Enter a word or phrase to see your result here.', image: 'Choose or capture an image to translate its text.',
    document: 'Choose a document to see its translated text here.', audio: 'Record a phrase to see your result here.',
    turn: 'Type or record a turn to start the conversation.', web: 'Enter a public HTTPS URL or paste text to translate.',
  })[tool.input] || 'Enter text to see your result here.';
  const wantsPair = ['Translate','Communicate'].includes(tool.category) || tool.input === 'script';
  return `<div class="page-heading"><div><h1>${e(tool.name)}</h1><p>${e(tool.description)}</p></div><div class="row-actions">${translation && !state.demo ? btn('Translation history','translation-history') : ''}${btn(`${icon('cards')}All tools`,'all-tools','','btn btn-light',state.busy)}</div></div>${modes.length > 1 ? `<div class="skill-tabs" role="group" aria-label="Tool modes">${modes.map(mode => btn(`${icon(toolCatalog.find(item => item.id === mode).icon)}${e(({translate:'Text','voice-translate':'Voice','camera-translate':'Camera','image-translate':'Image','live-conversation':'Conversation','web-translate':'Web text',writing:'Improve',paraphrase:'Paraphrase',summarize:'Summarize',pronunciation:'Pronunciation',tts:'Text-to-speech',stt:'Speech-to-text'})[mode])}`,'open-tool',`data-tool="${mode}" aria-pressed="${mode === id}"`,`tab ${mode === id ? 'active' : ''}`,state.busy)).join('')}</div>` : ''}
    <div class="tool-status"><span class="status-dot ${ready ? 'ready' : ''}">${e(status)}</span>${id !== 'tts' ? btn('Service details','setup','','btn btn-ghost') : '<span>Voice availability is checked when you play.</span>'}</div>
    ${tool.limitation ? `<p class="feature-note">${e(tool.limitation)}</p>` : ''}
    ${translation && !state.demo ? '<p class="feature-note">Source text and results are saved in your private translation history.</p>' : ''}
    <div class="tool-workspace"><section class="card tool-input" aria-labelledby="tool-input-title"><div class="card-header"><h2 id="tool-input-title">${inputTitle}</h2>${icon(tool.icon)}</div><form id="language-tool-form" data-tool="${id}"><div class="language-pair">
      ${wantsPair || tool.input === 'audio' ? `<div class="form-field"><label for="tool-source">${id === 'live-conversation' ? 'Person A speaks' : 'From'}</label><select name="sourceLanguage" id="tool-source">${languageOptions(source,!['audio','turn','script'].includes(tool.input))}</select></div>` : ''}
      <div class="form-field"><label for="tool-target">${id === 'live-conversation' ? 'Person B speaks' : wantsPair ? 'To' : 'Language'}</label><select name="targetLanguage" id="tool-target">${languageOptions(target)}</select></div></div>
      ${id === 'live-conversation' ? `<div class="speaker-controls" role="group" aria-label="Who is speaking?"><span>Who is speaking?</span>${['A','B'].map(speaker => `<label><input type="radio" name="speaker" value="${speaker}" ${input.speaker === speaker || (!input.speaker && speaker === 'A') ? 'checked' : ''}>Person ${speaker}</label>`).join('')}${btn('New conversation','new-translation-conversation','','btn btn-ghost')}</div>` : ''}
      ${tool.input === 'image' ? imageOcrFields(state, tool, source, azureImage) : ''}
      ${tool.input === 'document' ? `${uploadField(file, false, state.busy || Boolean(file?.progress))}${pdfFields(state, file, source, azurePdf)}` : ''}
      ${tool.input === 'web' ? `<div class="form-field"><label for="website-url">Public HTTPS URL (optional)</label><input id="website-url" name="url" type="url" placeholder="https://example.com/article" value="${e(input.url || '')}" maxlength="2048"></div>` : ''}
      ${!['image','document','audio'].includes(tool.input) ? `<div class="form-field"><label for="tool-text">${id === 'live-conversation' ? 'Type a turn, or record it below' : tool.input === 'word' ? 'Word or short phrase' : tool.input === 'web' ? 'Or paste readable text / HTML' : 'Your text'}</label><textarea id="tool-text" name="text" dir="auto" rows="${tool.input === 'word' ? 3 : 7}" maxlength="${tool.input === 'web' ? 24000 : tool.input === 'word' ? 300 : 6000}" placeholder="${tool.input === 'word' ? 'A word you’d like to understand…' : 'Type or paste your text here…'}" ${state.busy ? 'disabled' : ''}>${e(input.text || '')}</textarea></div>` : ''}
      ${tool.input === 'audio' || tool.input === 'turn' ? `<div class="record-controls">${btn(`${icon(state.recording ? 'stop' : 'mic')}${state.recording ? 'Stop recording' : 'Record a phrase'}`,'record-tool','','btn',state.busy || state.recordingPending)}<span class="record-time" id="record-time">${audio ? 'Recording ready · up to 60 seconds' : '0:00'}</span></div><p class="feature-note">Select the spoken language first. Recordings are sent to the speech service and are not saved by the app.</p>` : ''}
      ${tool.input === 'script' ? `<div class="language-pair"><div class="form-field"><label for="from-script">Current script</label><select name="fromScript" id="from-script">${options([...new Set([...(languageMap[source]?.scripts || ['Latn']),'Latn'])].map(script => [script,scriptNames[script]]),input.fromScript || languageMap[source]?.scripts[0])}</select></div><div class="form-field"><label for="to-script">Convert to</label><select name="toScript" id="to-script">${options([...new Set([...(languageMap[source]?.scripts || ['Latn']),'Latn'])].map(script => [script,scriptNames[script]]),input.toScript || 'Latn')}</select></div></div><p class="feature-note">Transliteration changes the script and keeps the language. Some languages and script pairs depend on the provider.</p>` : ''}
      ${translation ? `<div class="form-field"><label for="translation-tone">Translation mode</label><select id="translation-tone" name="tone">${options([['natural','Natural'],['formal','Formal'],['informal','Informal']], input.tone || 'natural')}</select></div>` : ''}
      ${['writing','paraphrase','summarize'].includes(id) ? `<details class="tool-advanced"><summary>Tone and purpose</summary><div class="form-grid"><div class="form-field"><label for="writing-tone">Tone</label><select name="tone" id="writing-tone">${options(['natural','formal','friendly','professional','concise'].map(value => [value,value]),input.tone || 'natural')}</select></div><div class="form-field"><label for="writing-purpose">Purpose</label><input name="purpose" id="writing-purpose" maxlength="300" value="${e(input.purpose || '')}" placeholder="An email, essay, message…"></div></div></details>` : ''}
      ${tool.input === 'web' ? `<label class="checkbox-label"><input type="checkbox" name="isHTML" ${input.isHTML ? 'checked' : ''}>Pasted content contains HTML</label>` : ''}
      ${!['tts','stt','detect','transliterate'].includes(id) ? `<label class="checkbox-label learn-toggle"><input name="learn" type="checkbox" ${input.learn ?? state.data.preferences?.learnFromTools ?? true ? 'checked' : ''}>Help me learn from this result</label><p class="feature-note">Save useful words and generate a practice quiz in ${e(target)}. A separate language profile is added when needed.</p>` : ''}
      <p class="form-error" id="tool-form-feedback" role="alert"></p><div class="row-actions"><button class="btn" type="submit" ${state.busy || state.recording || state.recordingPending || state.uploadPending || !ready || !imageReady || !pdfReady ? 'disabled' : ''}>${state.busy ? '<span class="spinner" aria-hidden="true"></span>Working…' : `${icon(id === 'tts' ? 'play' : 'spark')}${actions[id] || 'Translate'}`}</button>${id === 'tts' ? btn('Stop','stop-voice','','btn btn-ghost') : ''}</div>
    </form></section><section class="card tool-output" aria-labelledby="tool-output-title"><div class="card-header"><h2 id="tool-output-title" tabindex="-1">${id === 'tts' ? 'Playback' : translation ? 'Translation' : 'Result'}</h2>${icon('spark')}</div>${result ? renderToolResult(state,result,translation,record) : `<div class="tool-empty">${icon(tool.icon)}<p>${state.busy ? 'Waiting for the result…' : id === 'tts' ? 'Choose a language with an installed device voice, then select Play.' : emptyResult}</p></div>`}</section></div>
    ${['speaking','listening','grammar'].includes(state.route) ? `<section class="card skill-next"><div><h3>${state.route === 'grammar' ? 'Turn a pattern into practice.' : state.route === 'speaking' ? 'Put your pronunciation into practice.' : 'Build your listening confidence.'}</h3><p>Generate a personal ${state.route === 'grammar' ? 'quiz' : state.route === 'speaking' ? 'read-aloud exercise' : 'listening exercise'} with your Content and Learning Path Agents.</p></div>${btn('Create my practice','tool-skill-practice',`data-language="${e(result?.targetLanguage || target)}" data-focus="${e((result?.practicePhrase || result?.text || '').slice(0,500))}" data-kind="${state.route === 'grammar' ? 'grammar' : state.route === 'speaking' ? 'speaking' : 'listening'}"`,'btn',state.busy)}</section>` : ''}`;
}
function renderToolResult(state,r,translation,record) {
  const language = languageMap[r.targetLanguage];
  return `${r.kind === 'detection' ? `<div class="detected-language">${e(r.text)}</div><p class="small muted">${Math.round(r.confidence * 100)}% · ${e(r.confidenceSource)}</p>` : `${r.kind === 'transcript' ? `<label class="small muted" for="transcript-editor">Editable transcript</label><textarea id="transcript-editor" class="transcript-editor" dir="auto">${e(r.text)}</textarea>` : `<div class="translated-text" tabindex="0" aria-label="Result text" role="region" dir="${language?.direction || 'auto'}">${e(r.text)}</div>`}<div class="row-actions">${btn(`${icon('headphones')}Listen`,'listen-tool-result')}${btn('Copy','copy-tool-result')}${btn('Download text','download-tool-result')}</div>`}
    ${translation ? `<div class="row-actions">${btn('Share', 'share-translation')}${record ? btn((state.toolResult?.toolRecordId === record ? state.toolResult.favourite : state.data.toolHistory?.find(item => item.id === record)?.favourite) ? 'Remove favourite' : 'Favourite', 'favourite-translation', `data-id="${e(record)}"`) : ''}</div>
      <p class="small muted">${r.sourceLanguage === 'Auto' ? `Detected source · ${e(r.detectedLanguage || 'Unknown')}` : e(r.sourceLanguage)} → ${e(r.targetLanguage)}${r.tone ? ` · ${e(r.tone)}` : ''}${r.translationProvider ? ` · ${e(r.translationProvider)}` : ''}</p>` : ''}
    ${r.kind === 'dictionary' ? `<div class="dictionary-definitions">${r.definitions.map(item => `<div><span class="eyebrow">${e(item.partOfSpeech)}</span><p>${e(item.definition)}</p><blockquote>${e(item.example)}</blockquote></div>`).join('')}</div><div class="focus-chips">${r.synonyms.map(word => `<span>Similar: ${e(word)}</span>`).join('')}${r.antonyms.map(word => `<span>Opposite: ${e(word)}</span>`).join('')}</div>` : ''}
    ${r.phonetic ? `<section class="pronunciation-guide"><span class="eyebrow">PRONUNCIATION GUIDE · AI ESTIMATE</span><h3>${e(r.phonetic)}</h3>${r.syllables ? `<p>${r.syllables.map(e).join(' · ')}</p>` : ''}<p>${e(r.pronunciationGuidance || '')}</p>${r.practicePhrase ? `<p class="small">Try: ${e(r.practicePhrase)}</p>` : ''}</section>` : ''}
    ${r.explanation ? `<p class="tool-explanation">${e(r.explanation)}</p>` : ''}
    ${r.corrections?.map(c => `<div class="correction"><del>${e(c.original)}</del><strong>${e(c.corrected)}</strong><p>${e(c.explanation)}</p></div>`).join('') || ''}
    ${r.changes?.length ? `<details class="tool-advanced"><summary>What changed</summary><ul>${r.changes.map(change => `<li>${e(change)}</li>`).join('')}</ul></details>` : ''}
    ${r.extractedText || r.transcript ? `<details class="tool-advanced"><summary>${r.transcript ? 'Recognized speech' : 'Extracted source text'}</summary><p class="source-text" dir="auto">${e(r.transcript || r.extractedText)}</p><p class="small muted">${e(r.extractionSource === 'browser-extracted-text' ? 'Reviewed text extracted in the browser' : r.extractionSource || r.speechLimitation || '')}</p></details>` : ''}
    ${r.culturalContext ? `<details class="tool-advanced"><summary>Meaning and cultural context</summary><p>${e(r.culturalContext)}</p></details>` : ''}
    ${r.turns?.length ? `<div class="translation-turns">${r.turns.map(turn => `<div class="translation-turn"><span class="small muted">Person ${e(turn.speaker)} · ${e(turn.sourceLanguage)} → ${e(turn.targetLanguage)}</span><p dir="auto">${e(turn.transcript)}</p><strong dir="auto">${e(turn.translation)}</strong></div>`).join('')}</div>` : ''}
    ${r.notes?.length ? `<div class="feature-note">${r.notes.map(note => `<p>${e(note)}</p>`).join('')}</div>` : ''}
    ${r.practiceActivityId || state.toolResult?.activity ? `<div class="saved-practice"><h3>Your next practice is ready.</h3><p>Useful words and a quiz have been saved in ${e(r.targetLanguage)}.</p>${btn('Open my practice','open-tool-practice','','btn')}</div>` : ''}`;
}
export function profilePage(state) {
  const profiles = state.data.profiles || [{ ...state.data.profile, stats:state.data.stats }];
  return `<div class="page-heading"><div><h1>Profile</h1><p>Manage your learning languages and preferences. Each language has its own goals and progress.</p></div>${btn(`${icon('globe')}Add language`,'add-language','','btn',state.busy)}</div><div class="language-profile-grid">${profiles.map(profile => `<section class="card language-profile ${profile.language === state.data.profile.language ? 'selected' : ''}"><div class="card-header"><span class="language-dot">${e(profile.language.slice(0,2).toUpperCase())}</span><span class="small muted">${profile.language === state.data.profile.language ? 'Current learning language' : 'Saved language profile'}${state.demo ? ' · Sample' : ''}</span></div><h2>${e(profile.language)}</h2><p class="native-name">${e(languageMap[profile.language]?.native || '')}</p><div class="focus-chips"><span>${e(profile.level)}</span><span>${profile.dailyMinutes} min/day</span><span>${e(profile.trainingFocus || 'general')}</span></div><p class="profile-goal">${e(profile.goal)}</p><div class="profile-stats"><span>${profile.stats?.sessions || 0} interactions</span><span>${profile.stats?.totalWords || 0} words</span></div><div class="row-actions">${profile.language === state.data.profile.language ? btn('Edit preferences','settings') : btn('Switch to this language','switch-language',`data-language="${e(profile.language)}"`,'btn',state.busy)}</div></section>`).join('')}</div><section class="card account-preferences"><h2>Account preferences</h2><p>Your language preferences guide difficulty, regional expressions, and teaching style. Every profile has all learning tools.</p><div class="row-actions">${btn('Learning preferences','settings')}${btn('Light / dark theme','toggle-theme')}${btn('Translation defaults','translation-preferences')}${!state.demo ? btn('Sign out','logout','','btn btn-ghost') : ''}</div></section>`;
}
