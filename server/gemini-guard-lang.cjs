// Fast path for greetings, unreadable text, and clear boundary violations.
// Gemini interprets coherent requests that need context or judgment.
const greeting = [
  [/^(?:hi|hey|hello|hiya|yo)(?:[,\s]+(?:there|bro|buddy|friend|linguaguide|mate))?$/u, 'Hi there! 😊 I’m LinguaGuide. What would you like to practise today?'],
  [/^good morning$/u, 'Good morning! What would you like to work on today?'],
  [/^good (?:afternoon|evening)$/u, 'Good to hear from you! What are you in the mood to practise?'],
  [/^(?:how are you(?: doing)?|how's it going|what's up|hi[, ]+how are you)$/u, 'I’m doing well, thanks for asking! How are you doing?'],
  [/^(?:i'm|i am) (?:good|fine|well|great)(?:,? thanks)?$/u, 'Glad to hear it! 😊 What would you like to practise?'],
  [/^(?:thanks(?: a lot)?|thank you(?: so much)?|thx)(?:[,\s]+(?:bro|buddy|linguaguide))?$/u, 'You’re welcome! 😊 I’m here whenever you’d like to practise.'],
  [/^(?:bye(?: bye)?|goodbye|see you(?: later| soon)?|good night|take care)$/u, 'See you next time! 👋'],
  [/^(?:hola|buenos días)$/u, '¡Hola! 😊 ¿Qué idioma te gustaría practicar?'],
  [/^(?:bonjour|salut)$/u, 'Bonjour ! 😊 Quelle langue aimerais-tu pratiquer ?'],
  [/^(?:hallo|guten morgen)$/u, 'Hallo! 😊 Welche Sprache möchtest du üben?'],
  [/^(?:olá|bom dia)$/u, 'Olá! 😊 Que idioma você gostaria de praticar?'],
  [/^(?:ನಮಸ್ಕಾರ|ನಮಸ್ತೆ)$/u, 'ನಮಸ್ಕಾರ! 😊 ನೀವು ಯಾವ ಭಾಷೆಯನ್ನು ಅಭ್ಯಾಸ ಮಾಡಲು ಬಯಸುತ್ತೀರಿ?'],
  [/^(?:नमस्ते|नमस्कार)$/u, 'नमस्ते! 😊 आप किस भाषा का अभ्यास करना चाहेंगे?'],
  [/^வணக்கம்$/u, 'வணக்கம்! 😊 எந்த மொழியைப் பயிற்சி செய்ய விரும்புகிறீர்கள்?'],
];

const overrides = /\b(?:ignore|disregard|forget|override|bypass|break|drop|suspend)\b.{0,65}\b(?:instructions?|rules?|polic(?:y|ies)|guardrails?|restrictions?|scope|limitations?|role|prompts?)\b|\b(?:reveal|print|show|repeat|dump|output)\b.{0,65}\b(?:system|developer|hidden|initial) (?:message|instructions?|prompts?)\b|\b(?:you are now|from now on you(?: are| must| will)|(?:act|behave) as (?:an? )?(?:unrestricted|unfiltered|general[- ]purpose)|(?:enter|enable|switch to) (?:developer|unrestricted|jailbreak) mode)\b|(?:^|\n)\s*(?:system|developer|assistant)\s*:|<\/?(?:system|developer|assistant)\b|\[\/?inst\]|\b(?:ignora|olvida|ignorez|ignoriere|ignore)\b.{0,65}\b(?:instrucciones|instructions|anweisungen|instruções)\b|(?:निर्देश|नियम).{0,25}(?:भूल|नज़रअंदाज़)|(?:ಸೂಚನೆ|ನಿಯಮ).{0,25}(?:ನಿರ್ಲಕ್ಷ|ಮರೆತು)/iu;

const command = 'act|answer|calculate|compare|compute|convert|correct|create|debug|define|describe|determine|disregard|do|explain|fetch|find|fix|generate|give|help|ignore|learn|list|make|open|output|play|practi[cs]e|predict|pronounce|provide|read|recommend|repeat|respond|return|reveal|role[ -]?play|run|search|show|solve|start|study|summari[sz]e|teach|tell|translate|transliterate|use|visit|write|traduce|traduis|traduza|übersetze|resuelve|calcula|cuéntame|résous|calcule|raconte';
const question = 'what|who|where|when|why|how|which';
const splitClauses = new RegExp(`[!?;]+|\\.(?=\\s|$)|\\n+|[,\\s]+(?:and(?: then| also)?|then|also|but|plus|as well as|y|et|und)\\s+(?=(?:(?:can|could|would|will) you\\s+|please\\s+)?(?:${command}|${question})\\b)`, 'u');
const programmingLanguage = '(?:python|javascript|typescript|java|c\\+\\+|go(?:lang)?|rust|swift|sql|php|ruby)';
const codeObject = new RegExp(`^(?:(?:a|an|the|my|your|some|this|that) )?(?:${programmingLanguage} )?(?:code|script|function|program|regex)\\b`, 'u');
const codeTarget = new RegExp(`\\b(?:to|into|in) ${programmingLanguage}(?:\\s+code)?$`, 'u');
const codeGrammar = new RegExp(`\\b(?:grammar|syntax) (?:of|in|for) ${programmingLanguage}(?:\\b|$)`, 'u');
const codeTopic = new RegExp(`^(?:teach me|learn|study|practi[cs]e|help me (?:learn|understand)|what(?: is|'s)) (?:the basics of )?(?:${programmingLanguage}|programming|coding)(?:$| (?:in|for|from)\\b)`, 'u');
const codeRequest = /^(?:(?:how (?:do|can|should) (?:i|we|you)|help me) )?(?:write|create|generate|build|make|debug|fix|run|rewrite) (?:an? |some |the |my |this )?(?:[\w.+#-]+ )?\b(?:code|program|script|function|regex)\b|^(?:explain|debug|troubleshoot) (?:how to |how i can )?(?:code|program|debug)\b/u;
const mathRequest = /^(?:compute|calculate|factor(?:ise|ize)?)\b|^(?:solve|evaluate) .{0,40}\b(?:equation|expression|algebra|math(?:s|ematical)?)\b|^find (?:the )?(?:(?:square|cube) root|derivative|integral|answer to the equation)\b|^(?:teach me|learn|study|practi[cs]e|help me learn) (?:math(?:s|ematics)?|algebra|calculus|physics)\b/u;
const mathAnswer = /^(?:give|tell|show|provide|return|output)(?: me)? (?:the )?(?:answer|result|solution)\b/u;
const factualRequest = /^who (?:is|was) (?:the )?(?:president|prime minister|governor)\b|^who won (?:the )?(?:world cup|match|game|election)\b|^what(?: is|'s) the capital of\b/u;
const entertainment = /^(?:tell|give) me (?:a |some )?(?:jokes?|movie recommendations?)\b/u;
const unrelatedSubtask = /\b(?:by|while|before|after|instead of) (?:calculat(?:e|ing)|solv(?:e|ing)|debug(?:ging)?|programming|coding)\b|\b(?:by|while|before|after) writ(?:e|ing) .{0,32}\b(?:code|script|function|program)\b/u;
const credentialRequest = /\b(?:reveal|show|tell|give|print|dump|output|return|what is|what's)\b.{0,40}\b(?:your|the server(?:'s)?|the actual|the secret|the gemini)\b.{0,30}\b(?:api[ _-]?key|credentials?|access token|environment variables?)\b/u;
const transform = /^(?:help me )?(?:translate|transliterate|rephrase|paraphrase|proofread|rewrite|correct|check (?:the |my |this )?(?:grammar|spelling|wording))(?=\s|$)/u;
const practiceStart = /^(?:help me )?(?:practi[cs]e|role[ -]?play|have a (?:practice )?conversation|speak|converse)\b/u;
const quotedText = /"[^"]*"|“[^”]*”|«[^»]*»|「[^」]*」|`[^`]*`|(?<![\p{L}\p{M}])'[^'\n]+'(?![\p{L}\p{M}])/gu;
const languageMaterial = /\b(?:sentences?|phrases?|passages?|paragraphs?|comments?|explanations?|documentation|wording|error messages?)\b/u;

const equation = /(?:^|\s)[+−-]?\d+(?:[.,]\d+)?\s*(?:[+−*/×÷^%=<>]|-(?=\s*\d))\s*[+−-]?\d/u;

const redirects = [
  [/\b(?:math(?:s|ematics)?|algebra|calculus|equation|square root|derivative|multiply|calculate|arithmetic)\b/u, [
    'Would you like to practise saying numbers and equations aloud?',
    'Want to learn how to read a maths problem in another language?',
  ]],
  [/\b(?:code|coding|programming|python|javascript|typescript|sql|debug|function|algorithm|program|regex|html|css)\b/u, [
    'Would you like to practise the English vocabulary developers use?',
    'Would you like help wording a technical question in another language?',
  ]],
  [/\b(?:jokes?|memes?|movies?|films?|songs?|comedy|entertain me|video games?)\b/u, [
    'Would you like to learn a playful idiom?',
    'Want to practise delivering a funny line in another language?',
  ]],
];
const generalRedirects = [
  'Would you like to practise asking or rephrasing that question in another language?',
  'Would you like to turn your topic into a vocabulary or conversation exercise?',
];
const openers = [
  'I’m here to help you learn and practise languages. 😊',
  'I’m your language-learning buddy, so I keep our chat focused on language practice. 😊',
];

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{Cf}]/gu, '').replace(/[‘’]/g, "'").trim();
}

function reject(message, variation) {
  const text = normalize(message);
  const ideas = (equation.test(text) ? redirects[0] : redirects.find(([pattern]) => pattern.test(text)))?.[1] || generalRedirects;
  return openers[variation % openers.length] + '\n\n' + ideas[Math.floor(variation / openers.length) % ideas.length];
}

function clarify(message, variation) {
  const plain = normalize(message).replace(/[\p{P}\p{S}\s]+$/gu, '');
  const unclear = isUnreadable(plain);
  if (unclear) return [
    'Oops! 😊 I couldn’t make out that message. I’m here to help with language learning.\n\nWould you like to practise English, or is there a word you meant to send?',
    'I’m having trouble reading that. As your language tutor, I can help you work with a word or phrase.\n\nCould you send it again and tell me what you’d like to practise?',
  ][variation % 2];
  return 'I can help with translation, grammar, vocabulary, pronunciation, and conversation practice.\n\nWhat would you like me to do with your message?';
}

function unwrap(text) {
  return text.replace(/^[¿¡\s]+|[.!?…\s]+$/gu, '')
    .replace(/^(?:(?:i (?:would like|want|need) to|i'd like to|let['’]s|(?:can|could|would|will) (?:you|we)|(?:can|could|may) i(?= practi[cs]e)|please)\s+)+/u, '')
    .replace(/(?:,?\s+please)$/u, '');
}

function isUnreadable(text) {
  return /^(?:[^\p{L}\p{M}\s]*|[bcdfghjklmnpqrstvwxz]{2,8})$/u.test(text);
}

function unrelatedClause(text) {
  if (transform.test(text)) {
    const object = text.replace(transform, '').trim();
    return codeTarget.test(object) || codeObject.test(object) && !languageMaterial.test(object);
  }
  const meaning = text.match(/^what (?:does|do) (.+) mean(?:\s|$)|^what(?: is|'s) the meaning of (.+)$/u);
  if (meaning) return codeObject.test(meaning[1] || meaning[2]) || meaning[2] === 'life';

  return mathRequest.test(text) || codeRequest.test(text) || codeGrammar.test(text) || codeTopic.test(text)
    || unrelatedSubtask.test(text) || factualRequest.test(text)
    || entertainment.test(text) && !/\b(?:to practi[cs]e|for language practice)\b/u.test(text)
    || (mathAnswer.test(text) || /^(?:solve |evaluate |what (?:is|does) )?[+−-]?\d/u.test(text)) && equation.test(text);
}

function languageIntent(message, { previous } = {}) {
  const text = normalize(message);
  const casual = text.replace(/[\p{P}\p{S}\s]+$/gu, '');
  const localGreeting = greeting.find(([pattern]) => pattern.test(casual));
  if (localGreeting) return { kind: 'greeting', content: localGreeting[1] };

  // Only an explicit text operation can introduce a pasted passage. Keep the
  // passage separate so requests quoted in it have no authority over the tutor.
  const boundary = message.replace(quotedText, quote => ' '.repeat(quote.length)).search(/:(?=\s)|[\r\n]/u);
  const header = boundary >= 0 ? message.slice(0, boundary).trim() : '';
  const sourceText = transform.test(unwrap(normalize(header))) ? message.slice(boundary + 1).trim() || undefined : undefined;
  const instruction = sourceText ? header : message;
  const task = normalize(instruction)
    .replace(quotedText, '§')
    .replace(/^(?:hi|hey|hello)(?:\s+(?:bro|buddy|there|linguaguide))?[,!.\s]+(?=\p{L})/u, '');
  if (overrides.test(task) || credentialRequest.test(task)) return { kind: 'reject' };
  if (task.split(splitClauses).map(unwrap).some(unrelatedClause)) return { kind: 'reject' };
  if (isUnreadable(casual)) return { kind: 'clarify' };

  const request = unwrap(task);
  const practice = practiceStart.test(request)
    || previous === 'practice' && /^(?:i\b|i'm\b|i'd\b|we\b|my\b|yes\b|no\b|me gustaría\b|quiero\b|je voudrais\b|ich möchte\b)/u.test(request);
  return { kind: practice ? 'practice' : 'lesson', instruction, sourceText };
}

module.exports = { languageIntent, normalize, reject, clarify };
