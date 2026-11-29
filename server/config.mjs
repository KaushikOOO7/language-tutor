import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { languageCatalog } from '../public/languages.js';

function loadLocalEnvironment() {
  const envPath = resolve('.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2');
    }
  }
}

function endpoint(value, fallback) {
  const url = new URL(value || fallback);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('AI service endpoints must be HTTP(S) URLs without embedded credentials, queries, or fragments.');
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Remote AI endpoints must use HTTPS.');
  }
  return url.href.replace(/\/$/, '');
}

export function readConfig({ vercel = false } = {}) {
  if (!vercel) loadLocalEnvironment();
  const env = process.env;
  const deploymentHost = (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL) || env.VERCEL_URL;
  const origin = env.APP_ORIGIN || (vercel && deploymentHost ? `https://${deploymentHost}` : `http://localhost:${env.PORT || 3000}`);

  return {
    host: env.HOST || '127.0.0.1',
    port: Number(env.PORT || 3000),
    databasePath: resolve(env.DATABASE_PATH || './data/tutor.sqlite'),
    supabase: {
      url: env.SUPABASE_DB_URL || '',
      ca: env.SUPABASE_DB_CA_FILE ? readFileSync(env.SUPABASE_DB_CA_FILE, 'utf8') : undefined,
    },
    origin,
    secureCookie: env.COOKIE_SECURE === 'true' || (vercel && origin.startsWith('https://')),
    ai: {
      provider: env.AI_PROVIDER || 'disabled',
      model: env.AI_MODEL || '',
      apiKey: env.AI_API_KEY || '',
      baseUrl: endpoint(env.AI_BASE_URL, 'https://api.openai.com/v1'),
      timeoutMs: Math.min(120000, Math.max(1000, Number(env.AI_TIMEOUT_MS) || 45000)),
      allowKeyless: env.AI_ALLOW_KEYLESS === 'true',
      maxOutputTokens:Math.min(16000,Math.max(512,Number(env.AI_MAX_OUTPUT_TOKENS) || 8000)),
      tokenParameter:env.AI_TOKEN_PARAMETER === 'max_completion_tokens' ? 'max_completion_tokens' : 'max_tokens',
    },
    speech: {
      provider: env.SPEECH_PROVIDER || 'disabled',
      apiKey: env.SPEECH_API_KEY || '',
      baseUrl: endpoint(env.SPEECH_BASE_URL, 'https://api.openai.com/v1'),
      model: env.SPEECH_MODEL || 'whisper-1',
      region: env.AZURE_SPEECH_REGION || '',
      pronunciationLocales: (env.SPEECH_PRONUNCIATION_LOCALES || 'en-US,en-GB,es-ES,fr-FR,de-DE,it-IT,pt-BR,ja-JP,ko-KR,zh-CN,hi-IN').split(',').map(value => value.trim()).filter(Boolean),
    },
    translation: {
      provider: env.TRANSLATION_PROVIDER || 'llm',
      apiKey: env.TRANSLATION_API_KEY || '',
      region: env.TRANSLATION_REGION || '',
      baseUrl: endpoint(env.TRANSLATION_BASE_URL, 'https://api.cognitive.microsofttranslator.com'),
    },
    ocr: {
      provider: env.OCR_PROVIDER || 'disabled', apiKey: env.OCR_API_KEY || '',
      baseUrl: env.OCR_BASE_URL ? endpoint(env.OCR_BASE_URL, '') : '',
    },
  };
}

export const languages = Object.fromEntries(languageCatalog.map(language => [language.name, language.locale]));
export const levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const activityKinds = ['lesson', 'quiz', 'reading', 'writing', 'listening', 'speaking', 'conversation', 'vocabulary'];
