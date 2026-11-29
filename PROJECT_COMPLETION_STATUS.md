# Project Completion Status — Language Tutor Bot (LinguaGuide)

## Summary

All application code, security hardening, health monitoring, database adapter fixes, SQLite online backup tooling, and SQLite-to-PostgreSQL migration scripts are implemented and verified locally (`101/101` automated tests passing, syntax/build checks passing, and live HTTP verification passing on port `3000`).

Live cutover of the original `data/tutor.sqlite` (3 users / 133 rows), live queries against Supabase PostgreSQL (`SUPABASE_DB_URL`), live AI/Groq Whisper inference, and live production deployment could not be executed in this sandbox because `data/tutor.sqlite` and external service credentials (`SUPABASE_DB_URL`, `AI_API_KEY`, `SPEECH_API_KEY`) are not present in this environment.

## Completed in Codebase & Verified Locally

- **Database Adapters (`server/postgres.mjs`, `server/database.mjs`)**:
  - Removed temporary mock-pool fallback from `connectPostgres()` so invalid URLs or misconfigured PostgreSQL connections fail loudly with strict TLS (`rejectUnauthorized: true`).
  - Added `ping()` health check method to both `PostgresRepository` and SQLite `Repository`.
  - Added expired session cleanup (`DELETE FROM public.sessions WHERE expires_at < now()`) in `PostgresRepository.addSession`.
  - Added `::int` casts on `PostgresRepository.analytics` counts and empty-array guard in `PostgresRepository.runs`.
  - Added 15-minute stale workflow auto-recovery to SQLite `Repository.startRun` to match PostgreSQL behavior.
- **SQLite Backup & PostgreSQL Migration Tooling (`scripts/backup-sqlite.mjs`, `scripts/migrate-sqlite-to-postgres.mjs`, `package.json`)**:
  - `npm run db:backup` (`scripts/backup-sqlite.mjs`): creates a consistent online backup via `node:sqlite`'s `backup()` API (including committed WAL changes), refuses to overwrite an existing backup path, validates `PRAGMA integrity_check` and `PRAGMA foreign_key_check`, and verifies row counts across all 20 tables without modifying the original SQLite database.
  - `npm run db:migrate:sqlite-to-pg` (`scripts/migrate-sqlite-to-postgres.mjs`): reads SQLite read-only, verifies schema presence across all 20 PostgreSQL tables, skips `sessions` cleanly, stops and reports if target PostgreSQL already contains conflicting rows, inserts the 19 application tables in strict foreign-key order inside a single transaction with boolean/JSONB conversions, and verifies post-import row counts before committing (`--dry-run` and `--verify-only` supported).
- **Security, Auth & API Endpoints (`server/auth.mjs`, `server/app.mjs`, `server/ai/speech.mjs`)**:
  - Added `GET /api/health` returning live database reachability and active persistence engine (`supabase` or `sqlite`).
  - Revoked any prior `lt_session` cookie token during login/registration in `createSession()` to prevent session fixation.
  - Added malformed URL percent-encoding protection (`400 INVALID_PATH` instead of `500`) and proxy-aware + per-email auth rate limiting.
  - Mapped HTTP `400` and `429` speech upstream errors cleanly in `SpeechService` (compatible with Groq `whisper-large-v3-turbo` and Azure Speech).
- **LinguaGuide & Setup UX (`public/linguaguide.js`, `public/ecosystem.css`, `public/app.js`)**:
  - Added a direct one-click `New` conversation button in the LinguaGuide chat header alongside `History` and `Close`.
  - Documented Groq Whisper (`SPEECH_PROVIDER=openai-compatible`, `SPEECH_BASE_URL`, `SPEECH_MODEL`) in the Provider Setup modal.

## External / Environment-Dependent Actions Remaining

Run these commands once `data/tutor.sqlite` and environment secrets are available:

1. **Back up the original SQLite database (non-destructive)**:
   ```bash
   npm run db:backup -- --source ./data/tutor.sqlite
   ```
2. **Dry-run and verify SQLite-to-PostgreSQL migration against Supabase**:
   ```bash
   SUPABASE_DB_URL="..." SUPABASE_DB_CA_FILE="./server/certs/prod-ca-2021.crt" npm run db:migrate:sqlite-to-pg -- --source ./data/tutor.sqlite --dry-run
   ```
3. **Execute live SQLite-to-PostgreSQL import (if target tables are empty)**:
   ```bash
   SUPABASE_DB_URL="..." SUPABASE_DB_CA_FILE="./server/certs/prod-ca-2021.crt" npm run db:migrate:sqlite-to-pg -- --source ./data/tutor.sqlite
   ```
4. **Configure production environment variables** (`SUPABASE_DB_URL`, `SUPABASE_DB_CA_FILE`, `AI_PROVIDER`, `AI_MODEL`, `AI_API_KEY`, `AI_BASE_URL`, `SPEECH_PROVIDER`, `SPEECH_BASE_URL`, `SPEECH_MODEL`, `SPEECH_API_KEY`, `APP_ORIGIN`, `COOKIE_SECURE=true`) and verify `GET /api/health` returns `"persistence": "supabase"`.
5. **Run headless browser E2E smoke tests** (`scripts/browser-smoke.mjs`, `scripts/browser-ocr-smoke.mjs`, `scripts/browser-pdf-smoke.mjs`) in an environment with Chromium installed.
