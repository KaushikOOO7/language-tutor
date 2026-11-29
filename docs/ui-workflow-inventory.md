# Lingua UI and workflow inventory

Lingua is a native JavaScript single-page application. The 16 pages use hash routes. Shared templates render in `#app`, forms and actions use delegated events, and LinguaGuide stays mounted independently so it can follow the current page. Account dialogs use the native dialog element.

| Page or surface | Route | Existing workflows |
| --- | --- | --- |
| Home | `#dashboard` | Daily goal, weekly minutes, streak, vocabulary, recommendations, practice shortcuts, AI team, and quick tools |
| Learn | `#practice` | Generate lessons, quizzes, reading, writing, listening, speaking, and grammar activities. Answer questions, play audio, record speech, and view assessment and specialist feedback. |
| AI Tutor | `#conversation` | Saved conversation, message submission, structured explanations and examples, grammar corrections, and recommendations |
| Translate | `#translate` | Text, voice, camera, image, turn-based conversation, document, and website translation. Copy, listen, share, download, save to history, or practice from the result where available. |
| Speaking | `#speaking` | Pronunciation guidance and device playback, with microphone practice reached through Learn |
| Grammar | `#grammar` | Check and explain corrections, then practice a grammar pattern |
| Vocabulary | `#vocabulary` | Search saved words, reveal flashcards, and rate recall for scheduled review |
| Writing | `#writing` | Writing feedback, paraphrasing, and summarization |
| Listening | `#listening` | Device text-to-speech and microphone speech-to-text |
| Dictionary | `#dictionary` | Definitions, examples, synonyms, and antonyms |
| Documents | `#documents` | Upload a supported document, extract readable text, translate, and export results |
| Progress | `#progress` | Streak, completion and practice activity, measured scores, and progress analysis |
| Profile | `#profile` | View, add, and switch language profiles, edit account preferences, and sign out |
| Language Tools | `#tools` | Filter all 17 tools by category, including transliteration and language detection |
| Learning path | `#path` | Generate and view a plan, then start activities in it |
| Your AI team | `#agents` | View all 14 agents, check status, and inspect recent run traces |
| LinguaGuide | Floating launcher and search | Send page-aware questions, follow suggested actions, reopen and search history, rename or delete conversations, copy or regenerate a reply, and cancel a request |
| Global and account dialogs | Header, sidebar, and contextual actions | Register, sign in, sign out, search and open results, change appearance, choose translation defaults, view provider setup, and review notifications |
| Translation history | Translate and Documents actions | Search, review, favourite, reopen, and share saved translations |

## Server boundaries

- Public reads are `GET /api/status` and `GET /api/session`. Account writes use `POST /api/auth/register`, `/api/auth/login`, and `/api/auth/logout`.
- Protected learning reads are `GET /api/dashboard`, `/api/runs`, `/api/activity`, `/api/search`, `/api/profiles`, `/api/translations`, and `/api/notifications`. Related writes use `POST /api/profile`, `/api/profiles`, `/api/profiles/select`, `/api/preferences`, `/api/translations/favourite`, and `/api/notifications/read`.
- `POST /api/workflows/:workflow` supports conversation, activity generation and assessment, speaking, vocabulary review, plan generation, and progress analysis. `POST /api/tools/:tool` handles server-backed tool requests. Device text-to-speech runs in the browser.
- LinguaGuide reads `GET /api/guide/conversations` and `/api/guide/messages`. It writes to `POST /api/guide/reply`, `/api/guide/rename`, and `/api/guide/delete`.
- The server verifies account credentials, issues HttpOnly sessions, protects learner data, and coordinates provider calls. SQLite and Supabase PostgreSQL implement persistence for profiles, activity, conversations, vocabulary, and history. Browser regression tests use isolated in-memory SQLite.

## Modernization priorities

1. Refine the existing green palette, typography, controls, and surfaces in both themes.
2. Give authentication a distinct layout with accessible password controls, field feedback, and in-flight submission handling.
3. Group the existing destinations, keep them available at narrow widths, and put the dashboard’s key actions and real learning data first.
4. Refine learning, tool, history, and chat surfaces around their existing controls and result shapes.
5. Recheck all routes, account flows, protected data, keyboard interaction, long localized content, and mobile layouts.
