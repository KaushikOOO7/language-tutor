# Language Tutor Bot enhancement audit

The initial source audit covered the app shell, hash routes, tool catalog, AI orchestration, authentication, SQLite repository, PostgreSQL migration, provider adapters, preview fixtures, and tests. The baseline test suite passed 64 checks with local HTTP access.

| Area | Initial status | Upgrade |
| --- | --- | --- |
| Navigation | Implemented. Home, Learn, AI Tutor, Translate, Speaking, Grammar, Vocabulary, Writing, Listening, Dictionary, Documents, Progress, Profile, Language Tools, Learning path, and Your AI team. | Shared the existing route and tool registry with LinguaGuide. The original routes and catalog remain the entry points for tools and activities. |
| LinguaGuide | Missing from the checked-out source. The full-page AI Tutor had saved messages per learner and language. | Added a single persistent launcher using the existing chat icon, tutor avatar, and theme. Added searchable message history, explicit feature navigation, clarifications, and a shared command bar entry point. |
| Search | Keyword search for tools, saved words, learning resources, language profiles, and activities. | Added natural-language requests through the LinguaGuide panel. |
| AI Tutor | Partially implemented. The 14 specialist agents already used preferred languages, CEFR goals, saved messages, and learning context. | Added saved explanation, real-world example, practice question, feedback, and next learning recommendation to new tutor responses. Previous messages render in their original format. |
| Translation | Partially implemented. The 17-tool catalog already included real translation, utterance transcription, OCR, document extraction, website text, device pronunciation, copy, and turn-by-turn translation. Tool records were saved. | Added searchable paginated translation history, favourites, register, and device sharing with clipboard fallback. Modality availability follows provider configuration. |
| Dashboard and progress | Partially implemented. SQLite supplied attempts, vocabulary, a UTC streak, basic charts, and AI insights. Static preview data was labeled for signed-out visitors. | Added a 28-day streak calendar, recorded time and completions, comparable monthly activity, evidence-labeled skills, and a next activity based on recent scores, due reviews, unfinished lessons, or the learner goal. |
| Courses, profiles, and notifications | Personalized curriculum plans, lesson records, assessment, preferences, multiple profiles, and vocabulary review were implemented in SQLite. Notifications were absent. | Connected the existing data models to PostgreSQL and added saved completion notifications with read status. Personalized curricula use the existing learning plans and generated activities. |
| Supabase and access control | Backend integration was missing. The repo tracked an 18-table initial PostgreSQL schema with RLS enabled and no browser-access policies. Node started with SQLite and authenticated its own HttpOnly cookies. | Added a PostgreSQL adapter, retained app authentication, and applied authenticated owner scoping through a transaction-local RLS role in the migration. |
| Test and sample data | Sample records were restricted to the signed-out preview. Test fixtures occupied test files and the browser smoke server. | Added two-account access tests, persisted guide and translation tests, and analytics checks. |

## Data and privacy

- The migration adds a conversation header table and reuses the existing `messages` table. Legacy tutor rows retain their existing content and keep a null conversation ID. A composite foreign key enforces matching conversation and message owners.
- Translation favourites extend `tool_history`. Notifications reference existing completed lesson activities. The existing learning tables continue to store profiles, goals, vocabulary, practice, attempts, writing, speaking, Tutor history, and plans.
- Learning workflow commits share the same transaction logic across SQLite and PostgreSQL. Guide turns save in one transaction. The conversation revision protects concurrent edits, and a request UUID keeps a retried send from adding a duplicate turn.
- PostgreSQL starts each learner transaction with the `language_tutor_app` role and the verified learner ID. The role cannot bypass RLS. Browser roles have no direct table grants. Account and session credentials remain behind the Node server.
- Existing app authentication stores salted scrypt hashes and hashed session tokens. Audio and uploaded file bytes are transient. Extracted text, transcriptions, and tool results can be stored in private history.
- Grammar accuracy uses explicitly tagged quizzes. Speaking measurements require speech provider evidence. Writing scores are labeled tutor estimates. Calendar periods use UTC, and only recorded attempts contribute learning time. A weak-area recommendation needs at least two qualifying sessions.
- Natural translations retain the configured Azure or AI translation workflow. Formal and informal variants use the configured AI model for register. Source-language detection follows the available service evidence and otherwise shows an unknown source.

## Supabase setup

1. Inspect the live project and migration history in Supabase. The supplied REST endpoint responded with HTTP 401 to an unauthenticated request. Live tables and policies could not be inspected from this workspace.
2. For an empty environment, apply `0001_initial_schema.sql` first. For a database that already has the baseline schema, use its migration history. Review and apply `0002_learning_ecosystem.sql` once after confirming the expected tables and columns.
3. Point `SUPABASE_DB_URL` at the project’s direct or session-pooler PostgreSQL connection in the app server’s secret store. The migration grants `language_tutor_app` to the user applying it. If the app connects as a different database login, grant that login membership and the permissions needed for the server authentication operations. Configure `SUPABASE_DB_CA_FILE` when a provider-specific root CA is required. The driver verifies TLS certificates.
4. Start the app. `/api/status` should report `supabase` persistence. Verify the hosting setup with two separate test accounts in an isolated project. SQLite remains available for local work and any existing SQLite records stay in their original file. Moving those records to PostgreSQL requires a separate import.
5. Configure the existing AI provider for open-ended guide replies, Tutor, and learning generation. Set speech, OCR, or Azure Translator credentials for the modalities that need them. Device playback requires an installed target-language voice.

The hosted database was left untouched. The migration contains additive schema changes, constraints, indexes, and role restrictions. Verification used separate accounts and disposable databases.

## Verification

| Check | Result |
| --- | --- |
| JavaScript syntax and diff checks | Passed. |
| Automated suite | 67 passed. Covers existing workflows plus guide restoration, one-question clarification, validated destinations, translation favourites, recorded analytics, notifications, and account isolation. |
| Chromium smoke | Passed at desktop and mobile sizes. Covers the 16 routes, 17 tools, bottom-right launcher, labels and timestamps, reload restoration, command navigation, structured Tutor replies, translation history, and signed-out privacy. |
| PostgreSQL smoke | Both migrations passed against a disposable PostgreSQL engine through the `pg` driver. Verified learning and translation writes, two-owner RLS checks, anonymous access denial, and cascading deletion of guide messages. |

Provider responses in these tests use fixtures. Hosted Supabase credentials, live provider behaviour, and microphone and camera hardware still need deployment verification.

## Changed files

| Area | Files |
| --- | --- |
| Browser | `public/app.js`, `public/catalog.js`, `public/eco-views.js`, `public/ecosystem.css`, `public/icons.js`, `public/index.html`, `public/linguaguide.js`, `public/views.js` |
| API and services | `server/app.mjs`, `server/auth.mjs`, `server/config.mjs`, `server/guide-api.mjs`, `server/index.mjs`, `server/tools/input.mjs`, and the definitions, language agents, LinguaGuide, orchestration, and tool workflows in `server/agents/` |
| Persistence | `server/database.mjs`, `server/guide-store.mjs`, `server/postgres.mjs`, `server/postgres-guide.mjs`, `server/learning/analytics.mjs`, `server/learning/commit.mjs`, `supabase/migrations/0002_learning_ecosystem.sql` |
| Setup and tests | `.env.example`, `package.json`, `package-lock.json`, `tests/fixtures.mjs`, `tests/http.test.mjs`, `scripts/browser-smoke.mjs`, `README.md`, `docs/architecture.md`, and this audit |
