import { readConfig } from './config.mjs';
import { Repository } from './database.mjs';
import { AIService } from './ai/providers.mjs';
import { SpeechService } from './ai/speech.mjs';
import { AgentOrchestrator } from './agents/orchestrator.mjs';
import { createApplication } from './app.mjs';
import { TranslationService } from './ai/translation.mjs';
import { OCRService } from './ai/ocr.mjs';

export async function startServer({ vercel = false } = {}) {
  const config = readConfig({ vercel });
  if (vercel && !config.supabase.url) {
    throw new Error('Set SUPABASE_DB_URL in Vercel Environment Variables before starting the backend.');
  }

  let repository;
  try {
    repository = config.supabase.url
      ? (await import('./postgres.mjs')).connectPostgres(config.supabase)
      : new Repository(config.databasePath);
    await repository.recoverInterruptedRuns();
  } catch (error) {
    console.error('Database startup failed:', error.code || error.name, 'Check your connection settings, schema migrations, and runtime role membership.');
    await repository?.close();
    throw new Error('Database startup failed.');
  }

  const ai = new AIService(config.ai);
  const speech = new SpeechService(config.speech);
  const translation = new TranslationService(config.translation);
  const ocr = new OCRService(config.ocr);
  const orchestrator = new AgentOrchestrator({ repository, ai, speech, translation, ocr });
  const server = createApplication({ config, repository, ai, speech, translation, ocr, orchestrator });
  server.listen(config.port, config.host, () => {
    console.log(`Language Tutor Bot: http://${config.host}:${config.port}`);
    console.log(`AI agents: ${ai.status().configured ? `configured (${config.ai.provider})` : 'not configured — the product preview contains labeled sample data'}`);
    console.log(`Persistence: ${config.supabase.url ? 'Supabase PostgreSQL' : 'local SQLite'}`);
    console.log(`Speech analysis: ${speech.status().configured ? `configured (${config.speech.provider})` : 'not configured'}`);
  });

  if (vercel) return;
  let stopping = false;
  function stop() {
    if (stopping) return;
    stopping = true;
    server.close(async () => { await repository.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 5000).unref();
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
