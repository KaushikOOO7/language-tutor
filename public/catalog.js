export const routes = { dashboard:['home','Home'], practice:['book','Learn'], conversation:['chat','AI Tutor'], translate:['globe','Translate'], speaking:['mic','Speaking'], grammar:['pen','Grammar'],
  vocabulary:['cards','Vocabulary'], writing:['pen','Writing'], listening:['headphones','Listening'], dictionary:['book','Dictionary'], documents:['document','Documents'], progress:['chart','Progress'], profile:['settings','Profile'],
  tools:['cards','Language Tools'], path:['path','Learning path'], agents:['spark','Your AI team'] };
export const routeTools = { translate:'translate', grammar:'grammar-check', writing:'writing', dictionary:'dictionary', documents:'documents', speaking:'pronunciation', listening:'tts' };
export const routeFor = id => ['translate','voice-translate','camera-translate','image-translate','live-conversation','web-translate'].includes(id) ? 'translate'
  : ['writing','paraphrase','summarize'].includes(id) ? 'writing' : id === 'grammar-check' ? 'grammar' : id === 'documents' ? 'documents' : id === 'dictionary' ? 'dictionary'
  : id === 'pronunciation' ? 'speaking' : ['tts','stt'].includes(id) ? 'listening' : 'tools';

export const translationTools = ['translate', 'voice-translate', 'camera-translate', 'image-translate', 'live-conversation', 'documents', 'web-translate'];

export const toolCatalog = [
  { id:'translate', name:'AI Text Translator', category:'Translate', icon:'globe', description:'Translate text and understand its meaning and cultural context.', needs:['ai','translation'], input:'text' },
  { id:'voice-translate', name:'Voice Translator', category:'Translate', icon:'mic', description:'Record a phrase, translate it, and turn it into a learning exercise.', needs:['ai','speech','translation'], input:'audio' },
  { id:'camera-translate', name:'Camera Translator', category:'Translate', icon:'camera', description:'Capture printed text with your camera, extract it, and translate.', needs:['ai','ocr','translation'], input:'image' },
  { id:'image-translate', name:'Image Translator', category:'Translate', icon:'image', description:'Extract and translate text from a PNG or JPEG image.', needs:['ai','ocr','translation'], input:'image' },
  { id:'live-conversation', name:'Live Conversation Translator', category:'Communicate', icon:'chat', description:'Take turns in two languages using text or short voice recordings.', needs:['ai','translation'], input:'turn', limitation:'Turn-based translation. Continuous simultaneous interpretation is not available.' },
  { id:'documents', name:'Document Translator', category:'Translate', icon:'document', description:'Translate PDF, DOCX, TXT, Markdown, CSV, or HTML into readable text.', needs:['ai','translation'], input:'document', limitation:'PDFs use configured OCR. Layout and PDF formatting are not preserved.' },
  { id:'web-translate', name:'Website & Text Translator', category:'Translate', icon:'globe', description:'Translate pasted content or readable text from a public HTTPS page.', needs:['ai','translation'], input:'web', limitation:'Public static web text only. Sign-in pages and pages rendered entirely with JavaScript are unsupported.' },
  { id:'grammar-check', name:'AI Grammar Checker', category:'Write', icon:'pen', description:'Correct grammar and learn the pattern behind each mistake.', needs:['ai'], input:'text' },
  { id:'writing', name:'AI Writing Assistant', category:'Write', icon:'pen', description:'Improve an email, message, essay, or professional document.', needs:['ai'], input:'text' },
  { id:'paraphrase', name:'AI Paraphrasing Tool', category:'Write', icon:'refresh', description:'Rewrite naturally while keeping the original meaning.', needs:['ai'], input:'text' },
  { id:'summarize', name:'AI Summarizer', category:'Understand', icon:'book', description:'Find the main ideas and summarize them in your chosen language.', needs:['ai'], input:'text' },
  { id:'dictionary', name:'Dictionary', category:'Understand', icon:'book', description:'Explore definitions, usage, examples, synonyms, and antonyms.', needs:['ai'], input:'word' },
  { id:'pronunciation', name:'Pronunciation Tool', category:'Speak & listen', icon:'mic', description:'Learn how a word is pronounced, hear a device voice, and practice aloud.', needs:['ai'], input:'word' },
  { id:'transliterate', name:'Transliteration Tool', category:'Understand', icon:'globe', description:'Convert a phrase between scripts without translating its meaning.', needs:['ai','translation'], input:'script' },
  { id:'detect', name:'Language Detection', category:'Understand', icon:'target', description:'Identify the language and script of a phrase, with uncertainty explained.', needs:['ai','translation'], input:'text' },
  { id:'tts', name:'Text-to-Speech', category:'Speak & listen', icon:'headphones', description:'Hear text using a target-language voice installed on your device.', needs:[], input:'text', limitation:'Device voice availability varies by language and browser. Audio download is not provided.' },
  { id:'stt', name:'Speech-to-Text', category:'Speak & listen', icon:'mic', description:'Turn a real microphone recording into editable text.', needs:['speech'], input:'audio', limitation:'Short recordings, up to 60 seconds. Recognition depends on the configured provider and language.' },
];
export const learningResources = [
  { id:'daily', title:'Personalized daily lesson', description:'A lesson adapted to your goals and recent practice.', kind:'lesson', focus:'Personalized daily practice', tags:['daily','beginner','advanced'] },
  { id:'grammar', title:'Grammar academy', description:'Understand a pattern, then practice it in context.', kind:'quiz', focus:'Grammar patterns and explanations from my recent mistakes', tags:['grammar','quiz'] },
  { id:'simulation', title:'Real-world conversations', description:'Practice cafés, interviews, introductions, or a situation of your choice.', kind:'conversation', focus:'A realistic conversation simulation', tags:['roleplay','conversation'] },
  { id:'exam', title:'Exam preparation', description:'Practice an exam skill at your level. These are original exercises, not official exam papers.', kind:'quiz', focus:'Original exam preparation exercises; ask which exam if not specified', tags:['IELTS','TOEFL','DELE','DELF','JLPT','exam'] },
  { id:'business', title:'Business & professional language', description:'Emails, interviews, meetings, and clear workplace communication.', kind:'writing', focus:'Business and professional writing', tags:['business','professional','email','interview'] },
  { id:'travel', title:'Language for travel', description:'Useful phrases for transport, food, directions, and accommodation.', kind:'lesson', focus:'Travel language and polite requests', tags:['travel','regional'] },
  { id:'culture', title:'Cultural expressions & idioms', description:'Understand everyday expressions and the context behind them.', kind:'reading', focus:'Cultural expressions, idioms, and regional usage; distinguish literal from figurative meaning', tags:['culture','idioms','dialect'] },
  { id:'accent', title:'Accent & pronunciation practice', description:'Read aloud and receive measurements when your speech provider supports the locale.', kind:'speaking', focus:'Accent and pronunciation read-aloud practice', tags:['accent','pronunciation','speaking'] },
  { id:'listening', title:'Listening comprehension', description:'Listen with an installed device voice and check what you understood.', kind:'listening', focus:'Listening comprehension in everyday situations', tags:['listening','audio'] },
  { id:'reading', title:'Reading comprehension', description:'Read an original passage and practice understanding details.', kind:'reading', focus:'Reading comprehension at my current level', tags:['reading','comprehension'] },
  { id:'writing', title:'Writing improvement', description:'Build clear, natural sentences with feedback on your response.', kind:'writing', focus:'Writing practice and improvement', tags:['writing','sentences'] },
  { id:'vocabulary', title:'Vocabulary & spaced repetition', description:'Build and review a collection of words useful to you.', kind:'vocabulary', focus:'Useful vocabulary', tags:['words','flashcards','spaced repetition'] },
];
