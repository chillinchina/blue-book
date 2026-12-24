# Blue Book — Architecture

Blue Book is a mobile-first, installable PWA that gives college students one place for notes, spaced-repetition flashcards, quizzes, lecture transcripts, planning, meals, grades, career prep, and everyday life skills. It is built as an npm-workspaces monorepo:

- **`apps/web`** — React + TypeScript + Tailwind PWA (Vite).
- **`apps/server`** — Node + TypeScript REST API, SQLite storage, AI gateway, collab websocket relay.
- **`packages/shared`** — Pure domain logic used by both sides (FSRS-style scheduler, grades/GPA, schedule builder, citations, food planner, gamification).

The product has one hard rule: **the safety baseline always runs first**. Every AI route checks the request for self-harm, harm-to-others, and emergency language before any provider is called. A triggered check returns a caring check-in with 988/911/trusted-contact options, never method information, never a confidentiality promise, and pauses AI study help until the student confirms they are safe.

---

## 1. Runtime view

```
Browser (PWA)
  ├─ React Router pages (lazy-loaded)
  ├─ TipTap notes, KaTeX math, Recharts charts, jsPDF exports
  ├─ Service worker + IndexedDB cache/outbox (offline reads + queued edits)
  ├─ HTTP polling for the public collab room (GET poll + PUT save)
  └─ fetch → /api/*  (session cookie/token auth)
                 │
                 ▼
Node / Express server (apps/server)
  ├─ auth middleware (session token → user)
  ├─ REST routers (auth, account, settings, notes, study, quizzes, lectures, calendar,
  │               courses, ai, state, gamification, notifications, citations, files,
  │               dashboard, shared, feeds)
  ├─ AI service ──► safety.checkSafety() ──► AIProvider
  │                                            ├─ GeminiProvider (GEMINI_API_KEY)
  │                                            ├─ NvidiaProvider (NVIDIA_API_KEY, Nemotron 3 on NVIDIA NIM)
  │                                            ├─ OpenAIProvider (OPENAI_API_KEY)
  │                                            ├─ FreeProvider (no key: pool of 8 free gateways, races up to 3 routes, audio on Kilo)
  │                                            └─ MockProvider (deterministic, default when FREE_AI_URL="")
  ├─ Crypto (libsodium XChaCha20-Poly1305) for data at rest
  ├─ SQLite database (data/bluebook.sqlite) with SQL migrations
  ├─ File storage (data/uploads) for lecture audio and imports
  └─ HTTP shared-note room (GET /api/shared/:token poll + PUT save; no WebSocket needed)
```

### Freebuff Sites Worker runtime

`npm run build` also runs `scripts/build-worker.mjs`, which bundles `apps/server/src/worker.ts` into `apps/web/dist-worker/worker/index.js` for Freebuff Sites. The Worker:

- serves static files from `env.ASSETS` and sends `/api/*` to an Express server created with `buildApp({ serveStatic: false })` through `cloudflare:node`'s `handleAsNodeRequest(8080, request)`;
- replaces `db`, `crypto`, `ai/pdf`, `ai/localOcr`, `platform/audioStore`, and `platform/ankiStore` with Worker versions at build time (esbuild alias plugin);
- runs SQLite with the asm.js build of `sql.js` (Workers block runtime WebAssembly compilation) and persists a full snapshot to R2 (`bluebook/db.sqlite`) after writes; a lease row in D1 (`worker_locks`) serializes API requests across isolates;
- encrypts data with AES-256-GCM and hashes passwords with PBKDF2-SHA256 (100,000 rounds, the Cloudflare Workers limit) via `node:crypto` (libsodium's browser build cannot start inside Workers), and extracts selectable PDF text with `unpdf`;
- stores lecture audio in R2 (`audio/<id>`, saved as `r2:audio/<id>`) and reads Anki collections with an in-memory `sql.js` database.

`freebuff-site.json` is the Sites deploy manifest and `wrangler.jsonc` mirrors its compatibility date, flags, bindings (`DB`, `FILES`, `ASSETS`), and asset directory for local `wrangler dev` runs. The Node server entry (`apps/server/src/index.ts`) is unchanged in behavior and still uses better-sqlite3, libsodium, the filesystem, and the WebSocket collab relay.

### Technology choices

| Layer | Choice | Why |
| --- | --- | --- |
| Web UI | React 18, React Router 6, TypeScript, Tailwind CSS 3.4, custom shadcn-style UI kit | Fast, accessible, small bundle, full control of the visual style |
| Rich text | TipTap 2 + KaTeX + lowlight | Notes with headings, tasks, tables, code, and `$math$` |
| PWA | `vite-plugin-pwa` | Precached app shell, manifest, installable, offline reads |
| Charts/export | Recharts, jsPDF | Study stats, grade charts, printable/PDF reports |
| Collab | HTTP polling + `PUT /api/shared/:token` | Shared plain-text room without accounts or WebSockets |
| Server | Node 24.22.1, Express, TypeScript (`tsx`); the same Express app is bundled as a Cloudflare Worker for Freebuff Sites | Simple single-process Node deployment, with a hosted Worker option |
| Database | SQLite: better-sqlite3-style access through `src/db.ts` on Node, in-memory `sql.js` (asm.js) with an R2 snapshot on Sites; SQL migrations in `src/migrations` | Zero-ops, portable, easy backups, no native addon on Workers |
| Encryption | `libsodium-wrappers-sumo` (XChaCha20-Poly1305, Argon2id) on Node; AES-256-GCM + PBKDF2-SHA256 (100,000 rounds) via `node:crypto` in the Sites Worker | Authenticated encryption for sensitive columns at rest |
| AI | One `AIProvider` interface with `MockProvider`, `GeminiProvider`, `NvidiaProvider`, `FreeProvider`, and `OpenAIProvider` | Works offline with mock, runs keyless with Free AI, or swaps to a keyed provider with env vars |
| Tests | Vitest (unit) + Playwright (E2E) | Shared pure logic is easy to test; browser E2E for the core pipeline |

### Folder layout

```
apps/
  server/
    src/
      index.ts            # Express app, static serving, SPA fallback, collab ws
      config.ts           # env parsing (PORT, DATA_DIR, AI_PROVIDER, PUBLIC_URL…)
      crypto.ts           # libsodium key loading, encryptJson/decryptJson
      db.ts               # SQLite handle + helpers
      migrations/         # ordered SQL migrations
      seed.ts             # demo account and sample semester
      auth.ts             # session handling, requireUser, HttpError, asyncRoute
      routes/             # one router per API area (see §4)
      services/           # notes, study, quizzes, lectures, calendar, gamification, ai…
      ai/
        types.ts          # AIProvider interface + message/task types
        mock.ts           # deterministic mock provider
        gemini.ts         # Google Gemini adapter (free-tier friendly)
        nvidia.ts         # NVIDIA NIM adapter (Nemotron 3, OpenAI-compatible)
        free.ts           # keyless Free AI adapter (races routes across gateways, cooldowns, local OCR fallback)
        freeRoutes.ts     # keyless Free AI route catalog (53 chat models + 16 image readers on 8 gateways)
        localOcr.ts       # local Tesseract OCR fallback for images (no key, no quota)
        chatApi.ts        # shared OpenAI-compatible payload, answer and error helpers
        parse.ts          # shared loose JSON, transcript and think-tag parsing
        audio.ts          # WAV wrapping, chunking and joining
        speech.ts         # shared word-level speech scoring
        pdf.ts            # shared local text-PDF extraction
        openai.ts         # OpenAI adapter
        safety.ts         # crisis/harm/emergency detection + response copy
        prompts.ts        # system prompts and integrity-mode rules
      text.ts             # htmlToText, splitSentences, keyTerms, stripMarkdown
  web/
    src/
      App.tsx             # all routes, lazy imports, auth gate, NotFound
      pages/              # Auth, Home, Notes, NoteEditor, Collab, Flashcards, DeckDetail,
                          # Study, Quizzes, Quiz, Lectures, LectureDetail, Homework,
                          # Reading, Writing, Focus, CheatSheet, AiBuddy, Advisor, Emails,
                          # Calendar, Grades, ScheduleBuilder, Groups, Food, Language,
                          # Career, Campus, LifeSkills, Habits, Tasks, WeeklyReset, Attendance,
                          # ExamPlanner, Budget, Scholarships, Readings, Sleep, DailyLife, Wellness,
                          # StudyHub, StudyKit, CampusBoard, MoneyTools, CareerPlus, Toolbox, Settings
      components/         # Shell, nav, Logo, Markdown, ui kit, dialogs, PhotoTextUpload (photos → combined text),
                          # KickstartCard (daily Home prompt), SaveStatus
      context/AppContext  # auth, theme/appearance, settings, gamification, safety gate, toasts
      lib/                # api client (cache/outbox), hooks, utils, useModuleState (encrypted module-state sync),
                          # collegeTools, kickstart, examPlan, sleep, gradeTools, readingTime (college-life helpers),
                          # dailyLife, wellness, studyHub, studyKit, campusBoard, moneyTools, careerPlus, toolbox
      index.css           # tokens, components, editor/markdown/print styles
packages/
  shared/src/             # scheduler.ts, grades.ts, schedule.ts, citations.ts,
                          # gamification.ts, food.ts, recipe data/engine/formats/catalog,
                          # plus shared types
tests/
  unit/                   # Vitest tests for shared logic and safety
  e2e/                    # Playwright specs for core flows
docs/
  ARCHITECTURE.md, KNOWN_LIMITATIONS.md
```

---

## 2. Data model

All user content is scoped by `user_id`. Sensitive payload columns (note bodies, chat messages, AI memories, profile contact info, settings, module state, lecture transcript text, calendar details, quiz contents) are stored as encrypted envelopes produced by `encryptJson` and decoded only in server memory. The diagram below shows the logical tables and the fields used for indexing, filtering, and scheduling; JSON columns are encrypted payloads unless marked otherwise.

```mermaid
erDiagram
    users {
        TEXT id PK
        TEXT email UK
        TEXT password_hash
        TEXT display_name
        TEXT account_type "student | guest"
        TEXT created_at
        TEXT deleted_at "7-day grace delete"
    }
    sessions {
        TEXT id PK
        TEXT user_id FK
        TEXT token_hash
        TEXT expires_at
        TEXT created_at
    }
    settings {
        TEXT user_id PK, FK
        TEXT payload_encrypted "appearance, AI, notifications, privacy"
        TEXT updated_at
    }
    ai_memories {
        TEXT id PK
        TEXT user_id FK
        TEXT payload_encrypted "text, category, enabled"
        TEXT created_at
    }
    notes {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT content_encrypted "HTML body"
        TEXT color
        TEXT plain_text "for search, links, collab seed"
        TEXT created_at
        TEXT updated_at
    }
    note_links {
        TEXT id PK
        TEXT note_id FK
        TEXT target_note_id FK
        TEXT user_id
    }
    note_shares {
        TEXT id PK
        TEXT note_id FK
        TEXT user_id
        TEXT token UK
        BOOLEAN allow_comments
        TEXT created_at
        TEXT revoked_at
    }
    note_comments {
        TEXT id PK
        TEXT note_id FK
        TEXT share_token
        TEXT author_name
        TEXT payload_encrypted "comment text"
        TEXT created_at
    }
    note_chunks {
        TEXT id PK
        TEXT note_id FK
        TEXT user_id
        INTEGER position
        TEXT text
        TEXT embedding_json "vector for semantic search"
    }
    decks {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT subject
        TEXT source_note_id FK
        TEXT source_lecture_id FK
        TEXT created_at
    }
    cards {
        TEXT id PK
        TEXT deck_id FK
        TEXT user_id
        TEXT type "basic | cloze | mcq | occlusion"
        TEXT payload_encrypted "front/back/options/boxes"
        REAL stability
        REAL difficulty
        INTEGER reps
        INTEGER lapses
        INTEGER state "0 new 1 learning 2 review 3 relearning"
        TEXT due
        TEXT last_review
    }
    reviews {
        TEXT id PK
        TEXT card_id FK
        TEXT user_id
        INTEGER rating "1 Again .. 4 Easy"
        TEXT reviewed_at
        INTEGER scheduled_days
    }
    quizzes {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT source_type "note | lecture | text"
        TEXT source_id
        TEXT payload_encrypted "settings/metadata"
        TEXT created_at
    }
    quiz_questions {
        TEXT id PK
        TEXT quiz_id FK
        INTEGER position
        TEXT type "multiple_choice | short_answer | essay"
        TEXT payload_encrypted "prompt/options/answer/rationales/rubric"
        INTEGER points
        TEXT topic
    }
    quiz_attempts {
        TEXT id PK
        TEXT quiz_id FK
        TEXT user_id
        TEXT payload_encrypted "answers, scores, feedback"
        TEXT started_at
        TEXT finished_at
    }
    lectures {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT course
        TEXT status
        INTEGER duration_sec
        TEXT transcript_encrypted "segments with timestamps"
        TEXT study_guide_encrypted
        TEXT audio_path "private upload, optional"
        TEXT source "demo | upload | recording"
        TEXT created_at
    }
    lecture_notes {
        TEXT id PK
        TEXT lecture_id FK
        TEXT user_id
        INTEGER time_sec
        TEXT payload_encrypted "note text"
        TEXT created_at
    }
    calendar_events {
        TEXT id PK
        TEXT user_id FK
        TEXT title
        TEXT type "assignment | exam | study | personal | review"
        TEXT due_at
        TEXT payload_encrypted "details, reminders, course, priority"
        BOOLEAN completed
        TEXT source "manual | syllabus | lecture | quiz"
        TEXT created_at
    }
    courses {
        TEXT id PK
        TEXT user_id FK
        TEXT name
        TEXT code
        REAL credits
        TEXT color
        TEXT term
        BOOLEAN active
    }
    grade_categories {
        TEXT id PK
        TEXT course_id FK
        TEXT user_id
        TEXT name
        REAL weight
        INTEGER drop_lowest
        INTEGER position
    }
    grade_items {
        TEXT id PK
        TEXT category_id FK
        TEXT user_id
        TEXT title
        REAL score
        REAL max_score
        TEXT due_date
    }
    feed_tokens {
        TEXT id PK
        TEXT user_id FK
        TEXT token UK
        TEXT created_at
        TEXT rotated_at
    }
    lookup_cache {
        TEXT cache_key PK "doi/isbn/citation lookup"
        TEXT payload_json
        TEXT fetched_at
    }
    module_states {
        TEXT id PK
        TEXT user_id FK
        TEXT module "food | groups | campus | career | language | life_skills | …"
        TEXT payload_encrypted "module-owned state"
        TEXT updated_at
        UNIQUE "user_id + module"
    }
    xp_events {
        TEXT id PK
        TEXT user_id FK
        TEXT kind
        INTEGER points
        TEXT ref_id
        TEXT created_at
    }
    streak_freezes {
        TEXT id PK
        TEXT user_id FK
        TEXT day "YYYY-MM-DD"
        TEXT created_at
    }
    notifications {
        TEXT id PK
        TEXT user_id FK
        TEXT kind
        TEXT payload_encrypted "title, body, link"
        BOOLEAN read
        TEXT created_at
    }
    review_queue {
        TEXT id PK
        TEXT user_id FK
        TEXT module
        TEXT ref_id
        TEXT payload_encrypted "title, reason, due"
        TEXT status "open | cleared | done"
        TEXT created_at
    }
    chat_messages {
        TEXT id PK
        TEXT user_id FK
        TEXT mode "tutor | planner | writing | advisor | buddy …"
        TEXT payload_encrypted "role, content, actions"
        TEXT created_at
    }

    users ||--o{ sessions : "has"
    users ||--|| settings : "has"
    users ||--o{ ai_memories : "remembers"
    users ||--o{ notes : "owns"
    notes ||--o{ note_links : "links"
    notes ||--o{ note_shares : "shared via"
    notes ||--o{ note_comments : "receives"
    notes ||--o{ note_chunks : "indexed as"
    users ||--o{ decks : "owns"
    decks ||--o{ cards : "contains"
    cards ||--o{ reviews : "reviewed in"
    decks ||--o{ quizzes : "source for (optional)"
    notes ||--o{ decks : "source for (optional)"
    lectures ||--o{ decks : "source for (optional)"
    quizzes ||--o{ quiz_questions : "contains"
    quizzes ||--o{ quiz_attempts : "attempted in"
    users ||--o{ lectures : "records"
    lectures ||--o{ lecture_notes : "annotated by"
    users ||--o{ calendar_events : "plans"
    users ||--o{ courses : "takes"
    courses ||--o{ grade_categories : "weighted by"
    grade_categories ||--o{ grade_items : "contains"
    users ||--o{ feed_tokens : "subscribes via"
    users ||--o{ module_states : "stores"
    users ||--o{ xp_events : "earns"
    users ||--o{ streak_freezes : "uses"
    users ||--o{ notifications : "receives"
    users ||--o{ review_queue : "reviews"
    users ||--o{ chat_messages : "chats"
```

Notes on storage choices:

- **Spaced repetition** fields (`stability`, `difficulty`, `due`, `state`, `reps`, `lapses`) are plain columns so due-card queries and stats stay fast; card content is encrypted.
- **Deck/card import** supports CSV and Anki `.apkg` (SQLite + TSV media mapping). Card CSVs export as UTF-8 with a stable header.
- **`lookup_cache`** caches DOI/ISBN/citation metadata so the app never invents citation fields and avoids repeat network calls.
- **Migrations** live in `apps/server/src/migrations` and are applied in order at boot; `schema_migrations` tracks what ran.
- **Feature tables (migration `002_features.sql`):** `auth_tokens` (hashed single-use verify-email and reset-password tokens with purpose and expiry), `email_outbox` (every verification/reset email with delivery flag and error), `push_subscriptions` (browser Web Push endpoint, `p256dh`, `auth`, owner), `push_deliveries` (per-user, kind, ref, local day dedupe), `note_versions` (encrypted snapshot of title and HTML body with a reason and timestamp; latest 50 per note), and `ai_usage` (per-user UTC day request count and per-task JSON). `users.email_verified_at` records verification. Lecture transcripts and study guides, quiz/card payloads, and calendar events keep their existing encryption and scoping.

---

## 3. Core pipeline: note → cards → quiz → calendar

1. **Create/edit a note** (`POST /api/notes`, `PATCH /api/notes/:id`). The TipTap HTML is sanitized to plain text for search, `[[wikilinks]]` are resolved into `note_links`, and the note is chunked into `note_chunks`.
2. **Generate study assets** from the editor (`POST /api/notes/:id/ai` with `{action: "flashcards" | "quiz" | "explain" | "summary" | …}`) or any text. The AI service builds the prompt, calls `provider.structured<T>()`, validates the JSON with Zod, then creates:
   - a deck (`decks`) with new cards (`cards`, FSRS state 0, due now);
   - a quiz (`quizzes` + `quiz_questions`) with options, correct index, per-option rationales, and explanations.
3. **Study** (`GET /api/decks/:id`, `POST /api/cards/:id/review`). The shared `scheduleCard()` applies the rating and stores the next `due`. A session summary updates the streak and XP. Cram mode orders by weakness and never changes scheduling.
4. **Quiz** (`POST /api/quizzes/generate`, `POST /api/quizzes/:id/answer`, `POST /api/quizzes/:id/finish`). Answers are graded server-side (short answer and essay receive rubric-based feedback). A grading reply must include a score (clamped to 0-100) and feedback, plus at least one usable rubric row for an essay; an incomplete reply moves to the backup gateway in the free provider and is retried once, and after a second incomplete reply the route returns 502 with a clear message. Weak topics are pushed to `review_queue` and can become calendar study blocks.
5. **Calendar** (`POST /api/calendar/events`, `POST /api/calendar/events/:id/breakdown`). Deadlines can be split into study blocks that avoid conflicts. A lecture pipeline also creates a 25-minute review reminder event. An iCal feed (`GET /api/account/feed`, public read-only `GET /api/feeds/:token/calendar.ics`) lets students subscribe from their phone calendar.
6. **Review loop**: due cards, quiz misses, and lecture reminders appear on the Home dashboard (`GET /api/dashboard`) and in notifications.

### 3.1 Added study and account features

- **Email verification and password reset** (`routes/auth.ts`, `services/email.ts`): registering or upgrading a guest creates a 24-hour verify token; `POST /api/auth/forgot-password` creates a 1-hour reset token (generic response, 5 requests per email per 15 minutes in memory). Links point at `/verify-email?token=…` and `/reset-password?token=…`. Reset changes the password, marks the email verified, consumes the token, and deletes every session. Email goes through a Resend-compatible HTTPS API when `RESEND_API_KEY` or `EMAIL_API_KEY` is set; otherwise it is stored in `email_outbox`, and non-production responses include `devLink`. Outbox bodies and live links are encrypted at rest. In production the email routes require `PUBLIC_URL` (or `RENDER_EXTERNAL_URL`) so links never come from an untrusted `Host` header. Resend-verification requests are capped at 3 per account per 15 minutes in memory; forgot-password requests are capped at 5 per email per 15 minutes.
- **Browser push reminders** (`services/webPush.ts`, `services/pushReminders.ts`, `routes/push.ts`, `public/push-sw.js`): the browser subscribes with the VAPID public key from `GET /api/push/key` and posts the subscription to `/api/push/subscribe`. Subscription endpoints must be public HTTPS URLs; `assertPublicPushEndpoint` (backed by `services/netGuard.ts`) rejects localhost, private/reserved IP literals (including IPv4-mapped IPv6), and hostnames resolving to private addresses, and `sendWebPush` repeats the check. Every 60 seconds the server scan checks subscribed accounts with browser notifications enabled, skips quiet hours, builds scheduled-event (starts within 60 minutes, up to 3) and due-card reminders, de-duplicates each kind/ref per local day in `push_deliveries`, encrypts each payload with RFC 8291 `aes128gcm` (`encryptPushPayload`), and sends the encrypted record with a VAPID ES256 JWT. Gone endpoints (404/410) are removed. The service worker (`push-sw.js`, imported into the Workbox worker) shows the notification and opens its URL on click. `/api/push/test` sends immediately and ignores quiet hours.
- **AI usage meter and daily limit** (`services/aiUsage.ts`): every AI route call (chat, structured tasks, grading, transcription, OCR, TTS, speech, daily brief) checks and increments `ai_usage` after the safety check and before the provider call; note embeddings are not counted. `AI_DAILY_LIMIT` defaults to 0 (no daily cap); when it is set above 0, AI calls over the limit get 429 with the reset time, and the count resets at UTC midnight. `GET /api/ai/usage` returns used, limit, remaining, percent, reset time, and per-task counts for Settings.
- **Offline study packs** (`apps/web/src/lib/offlineStudy.ts`, `OfflinePacksPanel.tsx`): decks are saved from `GET /api/decks/:id`; quizzes from `GET /api/quizzes/:id/offline` (questions with answer keys and explanations, plus attempts). Packs live in the IndexedDB `packs` store (DB version 2). Offline card ratings queue `POST /api/cards/:id/review` and update local FSRS fields. Offline quiz attempts grade multiple choice on the device, store the attempt in the pack, and queue `POST /api/quizzes/:id/offline-submit`; during sync the server re-grades multiple choice and runs AI grading for short-answer and essay responses, stores the attempt, awards XP, and updates the review queue. Permanent 4xx rejections during replay are removed from the outbox and returned in `syncOutbox().rejected`, which the app surfaces as an error toast; network errors and 401/408/429 keep the queue blocked for a later retry. Saved packs are listed with pending outbox count in the Offline packs panel.
- **PDF text and scanned pages to photo OCR** (`apps/web/src/lib/pdfText.ts`, `apps/server/src/ai/pdf.ts`): when a PDF is chosen in the photo path (quiz, deck generation, add to deck, Homework help), the app first asks `POST /api/files/extract` for the PDF's selectable text, extracted with `unpdf` (pdf.js) on both Node and the hosted Worker. Text-based worksheet PDFs use that text directly and skip OCR. If the PDF has no selectable text (a scan or image-only pages), the PDF is loaded with `pdfjs-dist` in the browser, up to the first 10 pages are rendered to a canvas and encoded as JPEG, and each page is sent in order through `POST /api/ai/extract-text` as an image; skipped pages produce a warning.
- **Browser recordings to WAV** (`apps/web/src/lib/audioConvert.ts`): WebM/Opus or MP4/AAC recordings and non-MP3/WAV uploads are decoded with `AudioContext.decodeAudioData`, downmixed to mono 16-bit PCM WAV at 16 kHz (up to 7 minutes) or 8 kHz (up to about 15 minutes), staying under the ~14.5 MiB upload cap; MP3/WAV under the cap pass through unchanged.
- **Note version history** (`routes/notes.ts`, `services/notes.ts`): `note_versions` snapshots the title and encrypted HTML before an edit, restore, or collab write-back, keeps the latest 50 versions per note, and exposes list/get/restore routes. Restoring snapshots the current state first.
- **School calendar `.ics` import** (`services/ics.ts`, `routes/calendar.ts`): `POST /api/calendar/import/ics` accepts pasted/uploaded `.ics` text or a feed `url` (public HTTP(S) only, DNS resolution checks via `netGuard.ts` plus literal private/loopback/IPv4-mapped IPv6 rejection on every hop, manual redirect checks, 3 MB cap, 20 s timeout, 500 events max). VEVENTs are parsed (folded lines, UTC/local times, all-day dates); summaries containing exam/quiz/test/final/midterm become `exam` events, others become `deadline` events, matched by UID on re-import. An optional study-block pass adds a 45-minute deadline block or 90-minute exam block (two days before at 5 p.m., one day before at 5 p.m., or the next hour when closer) with `source: "ics-study"` and `sourceId` pointing at the event.
- **Timed exam mode** (`services/exams.ts`, `routes/quizzes.ts`): `POST /api/quizzes/exam` selects 3–20 unique questions from the student's existing quizzes, prioritizing missed questions and weak topics from attempts and `review_queue`, and creates a quiz with `source: "exam"` and `timeLimitSec` (5–180 minutes). The quiz page runs the countdown, auto-submits at zero (`timedOut`), and shows the score report plus a short study plan from weak topics and missed items. No AI call is needed to build the exam.
- **Flashcard Arcade** (`apps/web/src/lib/arcade.ts`, `apps/web/src/components/arcade/`, `pages/ArcadePage.tsx`, `routes/state.ts`): ten client-side games (Quiz Rush, Type Blitz, Match Mania, True or False, Boss Battle, Tower Stack, Tic-Tac-Toe Trivia, Term Bingo, Word Scramble, Letter Saver) generate questions from deck cards or the built-in 12-card starter pack. Pure helpers build multiple-choice, typed, true/false, scramble, letter, matching, and bingo questions; typed answers allow one or two typos for longer terms, and image occlusion and audio cards are skipped because the games use text. Best scores, wins, plays, and `lastPlayed` live in `/api/state/arcade` (`arcade` is an allowed state module); the hub waits for saved stats before launching and merges rounds with the saved copy if a load fails. `POST /api/gamification/game` validates the game ID, score bounds, deck ownership, round total against the deck's card count and per-game cap (`arcadeGameTotalCap`), and `correct <= total`, then awards 5–30 XP (`arcadeGameXp`) with the ref key `game:deckId:UTC-day`, so each game with a deck pays XP only once per UTC day. Customization lives under `settings.fun` (player name, avatar, stage, sound, confetti, pace, timer, direction), edited in Settings → Play & fun and in the Arcade quick-customize dialog; sound is synthesized with Web Audio and confetti is DOM animation, both skipped when disabled or when Reduce motion is on.
- **Phone-size layout fixes** (`index.css`): inputs use 16px text at ≤640px (to stop iOS zoom), headers use a `.safe-top` safe-area inset, buttons have a 44px minimum touch target, and `overflow-x: clip` prevents horizontal page scroll. The PWA manifest, service worker registration, and routes were verified at phone viewports.

---

## 4. API routes

All routes are under `/api` and return JSON unless noted. Authenticated routes require the session token; guest accounts are real limited accounts (lower card limit, upgradeable). Errors use `{ error: string, details?: ... }`. Safety blocks return HTTP 200 with `{ blocked: true, crisis: true, kind, message, resources, requiresAck: true }`.

| Area | Method & path | Purpose |
| --- | --- | --- |
| Health | `GET /api/health` | Liveness, provider name/model |
| Auth | `POST /api/auth/register`, `/login`, `/guest`, `/logout`, `/upgrade`, `/forgot-password`, `/reset-password`, `/verify-email`, `/verify-email/resend`; `GET /api/auth/me` | Email/password sessions, guest mode, guest upgrade, email verification, password reset |
| Account | `GET /api/account/export`; `POST /api/account/delete`, `/restore`; `GET /api/account/feed`; `POST /api/account/feed/rotate` | Full data export, 7-day grace deletion, calendar feed token |
| Settings | `GET /api/settings/profile`; `PATCH /api/settings/profile`, `/settings` | Profile (trusted contact), appearance, AI integrity/context, notifications, privacy |
| Notes | `GET /api/notes/templates`, `/api/notes`, `/api/notes/search-semantic`, `/api/notes/:id`, `/api/notes/:id/export`, `/api/notes/:id/comments`, `/api/notes/:id/versions`, `/api/notes/:id/versions/:versionId`; `POST /api/notes`, `/api/notes/:id/ai`, `/api/notes/:id/share`, `/api/notes/:id/comments`, `/api/notes/:id/versions/:versionId/restore`; `PATCH/DELETE /api/notes/:id` | CRUD, templates, semantic + keyword search, AI study tools, comments, share links, export, version history and restore |
| Shared (public) | `GET /api/shared/:token`, `/api/shared/:token/comments`; `POST /api/shared/:token/comments` | Read-only shared note and comments |
| Study | `GET/POST /api/decks`; `GET/PATCH/DELETE /api/decks/:id`; `GET /api/decks/:id/cram`; `POST /api/decks/:id/generate`; `POST /api/generate-deck`; `POST /api/decks/:id/cards`; `PATCH/DELETE /api/cards/:id`; `POST /api/cards/:id/review`; `GET /api/study/stats`; `GET /api/decks/:id/export.csv`; `POST /api/decks/import/csv`, `/api/decks/import/anki` | Decks, cards, scheduling, stats, CSV/Anki import/export |
| Quizzes | `GET/POST /api/quizzes/generate` (list/generate); `POST /api/quizzes/exam`; `GET /api/quizzes/:id`, `/api/quizzes/:id/offline`; `POST /api/quizzes/:id/answer`, `/finish`, `/next-round`, `/offline-submit` | Quiz generation (text, note, deck, lecture, or text read from one or more photos/PDF pages with `source: "photo"`), timed exams from weak topics and misses, grading, feedback, retakes, offline study packs and offline attempt sync |
| Review queue | `GET /api/review-queue`; `POST /api/review-queue/:id/clear`, `/:id/reopen` | Cross-module spaced review list |
| Lectures | `GET/POST /api/lectures`; `GET/PATCH/DELETE /api/lectures/:id`; `GET /api/lectures/:id/audio`; `POST /api/lectures/:id/notes`; `DELETE /api/lectures/:id/notes/:noteId` | Upload/record/demo lecture → transcript, study guide, deck, quiz, reminder; audio streaming; timestamped notes |
| Calendar | `GET/POST /api/calendar/events`; `PATCH/DELETE /api/calendar/events/:id`; `POST /api/calendar/events/:id/breakdown`; `POST /api/calendar/syllabus/parse`, `/commit`; `POST /api/calendar/import/ics`; `GET /api/calendar/export.ics` | Events, study-block breakdown, syllabus import, `.ics` feed/file import with study blocks, iCal export |
| Feeds | `GET /api/feeds/:token/calendar.ics` | Public read-only iCal subscription |
| Courses/Grades | `GET/POST /api/courses`; `PATCH/DELETE /api/courses/:id`; `PUT /api/courses/:id/grades` | Courses, weighted categories, items, GPA inputs |
| AI | `POST /api/ai/chat`; `GET/DELETE /api/ai/chat/history`; `GET/POST /api/ai/memories`; `PATCH/DELETE /api/ai/memories/:id`; `POST /api/ai/task`; `GET /api/ai/safety/state`; `POST /api/ai/safety/ack`; `GET /api/ai/usage`; `GET /api/ai/daily-brief`; `POST /api/ai/extract-text`; `POST /api/ai/tts`; `POST /api/ai/speech/score`; `POST /api/ai/practice/reward` | Chat, task dispatch, memory, safety state, daily usage meter/quota, extraction (Homework help and the multi-photo/PDF-page upload in the quiz and flashcard generators; one image per request), speech, practice rewards |
| Push | `GET /api/push/key`; `POST /api/push/subscribe`, `/unsubscribe`, `/test` | Web Push VAPID public key, browser subscription storage, test push |
| Module state | `GET/PUT /api/state/:module` | Per-account encrypted state for food, groups, campus, career, language, life skills, habits, to-dos, weekly reset, attendance, exams, budget, scholarships, readings, sleep, daily, wellness, studytools, studykit, campusboard, moneyplus, careerplus, toolbox, arcade best scores and stats, etc. |
| Gamification | `GET /api/gamification`; `POST /api/gamification/game`, `/freeze` | XP, level, streak, badges, streak freeze; arcade rounds award 5–30 XP once per game, deck, and UTC day |
| Notifications | `GET /api/notifications`; `PATCH /api/notifications/:id/read`; `POST /api/notifications/read-all`, `/test` | In-app reminders respecting module switches and quiet hours |
| Citations | `GET /api/citations/lookup`, `/lookup/cached` | DOI/ISBN metadata lookup with cache; no invented fields |
| Files | `POST /api/files/extract` | Extract text from images/PDF uploads |
| Dashboard | `GET /api/dashboard` | Aggregated home data: due cards, deadlines, notes, streak, brief |

Public share routes and the calendar feed are the only unauthenticated JSON endpoints. The collab room is served by the SPA route `/collab/:token`; clients poll `GET /api/shared/:token` and save with `PUT /api/shared/:token`.

---

## 5. AI layer

### 5.1 `AIProvider` interface

`apps/server/src/ai/types.ts` defines one interface used by every feature:

```ts
export interface AIProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsPhonemes: boolean;

  chat(messages: AIMessage[], options?: ChatOptions): Promise<string>;
  structured<T>(messages: AIMessage[], options: StructuredOptions): Promise<T>;

  transcribe(input: {
    data: Buffer;
    mime: string;
    filename?: string;
    durationSec?: number;
    title?: string;
    className?: string;
  }): Promise<TranscriptionResult>;

  scoreSpeech(input: {
    target: string;
    recognized?: string;
    language?: string;
    audio?: Buffer;
    mime?: string;
  }): Promise<SpeechScore>;

  synthesizeSpeech(input: { text: string; speed?: number }): Promise<SpeechAudio>;
  embed(texts: string[]): Promise<number[][]>;

  extractText(input: {
    kind: "image" | "pdf";
    data: Buffer;
    mime: string;
    name?: string;
  }): Promise<ExtractedText>;
}
```

**`MockProvider`** (`mock.ts`) is deterministic and runs with no keys. It generates real, editable output from the student's own text: definition/cloze flashcards, multiple-choice/short-answer/essay quizzes with per-option rationales, structured study guides, a ten-segment demo lecture transcript, local practice banks, keyword-based semantic vectors, and roleplay scripts (Spanish and French only). It clearly labels mock behavior in the UI where it matters (e.g. demo lecture audio, practice banks).

**`GeminiProvider`** (`gemini.ts`) calls the Gemini REST API (`v1beta`) with the `x-goog-api-key` header. It implements the same `AIProvider` interface: `generateContent` for chat, structured JSON (`responseMimeType: application/json`; the caller validates the JSON), images, scanned PDFs, inline audio transcription, and speech scoring; TTS with WAV output (retries with the legacy voice config on a 400 and wraps raw PCM in a WAV header); and `batchEmbedContents` for embeddings. Thinking parts are skipped when reading the reply.

**`NvidiaProvider`** (`nvidia.ts`) calls NVIDIA NIM (`https://integrate.api.nvidia.com/v1`, OpenAI-compatible) with `Authorization: Bearer $NVIDIA_API_KEY`. Chat and structured JSON tasks use `nvidia/nemotron-3.5-lightning-30b-a3b` with `chat_template_kwargs.enable_thinking=false`; OCR and inline audio transcription use the multimodal `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` (`image_url` / `audio_url` data links; WAV/MP3 transcription retries once with an `input_audio` part if `audio_url` is rejected); embeddings use `nvidia/nemotron-3.5-embed-8b` with `input_type` set from `EmbedOptions.purpose` (`passage` for indexing, `query` for searches) and 1024 dimensions by default; TTS calls the hosted Magpie function (`/v1/audio/synthesize`, multipart in, WAV out), maps the requested text language to a Magpie language and the configured voice (browser speech is used when no voice is set for that language), splits text into 1800-character pieces and joins the WAV audio (throwing on mismatched chunk formats so the client falls back to browser speech). The adapters share `parse.ts` (JSON, transcript and thinking-tag parsing), `audio.ts` (WAV and text helpers), `speech.ts` (word-level speech scoring) and `pdf.ts` (text PDF extraction). Think tags and `reasoning_content` are ignored, optional fields are retried once without them if the gateway rejects them, scanned PDFs return a clear limitation error, and files are capped at 15 MB inline.

**`FreeProvider`** (`free.ts`, routes in `freeRoutes.ts`) needs no API key. It posts to OpenAI-compatible `/chat/completions` endpoints with no `Authorization` header across a catalog of 53 chat models and 16 vision models on 8 keyless gateways: Free.ai (`https://api.free.ai/v1`, 12 chat models and 2 vision models), Kilo AI Gateway (6 chat models, 3 vision models, and audio transcription), GrexLabs (`https://grexlabs.in/api/v1`, 15 chat models), OVHcloud (`https://oai.endpoints.kepler.ai.cloud.ovh.net/v1`, 8 chat models and 3 vision models), BlockRun (`https://blockrun.ai/api/v1`, 9 chat models and 4 vision models), VLM Run (`https://gateway.vlm.run/v1/openai`, `qwen/qwen3.5-0.8b` for chat and 4 OCR/vision models), apiaifree (`https://api.apiaifree.com/v1`, `free-ai`), and Pollinations (`https://text.pollinations.ai/openai`, `openai-fast`). `buildFreeRoutes()` turns the configured model lists and `FREE_AI_EXTRA_GATEWAYS` into full route URLs; the two legacy Free.ai/Kilo routes are still built when no route pool is passed (the legacy unit tests use them). Each call picks routes by tier and a rotating gateway/model order so calls spread across gateways, skips routes or gateways whose in-memory cooldown is active (daily-limit 429 = 10 min whole gateway; other 429 = 60 s route, or 60 s whole VLM Run gateway; 402 free limit = 50 s gateway; 5xx = 20 s; network/timeout = 15 s; 400/401/403/404/422 = 10 min; invalid JSON or failed validation = 20 s), and falls back to soonest-expiring cooling routes only after healthy ones are gone. `pickNext()` reads cooldowns at pick time (so a gateway that hits a limit mid-request is skipped), prefers healthy routes over cooling ones, and keeps at least one attempt slot for every higher tier. `runPool()` races up to 3 routes at once with a short stagger (chat 140 ms, structured 220 ms, vision 90 ms, or the test override), starts the next route immediately when a route fails, aborts the losers when the first valid answer arrives, and caps a request at 12 routes with overall limits of 36 s chat, 62 s structured, and 65 s vision. The first reply that parses and passes the caller's optional `validate` check wins; invalid JSON or a failed validation check counts as a route failure. Chat routes with reasoning models get at least 3,200 output tokens, structured calls use 8,192, and vision routes use 1,600 (Kilo vision backup and BlockRun vision routes use 2,400). Audio transcription uses Kilo only (`audio_url` data links on `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, with the same `input_audio` retry and WAV/MP3 guidance as NVIDIA). It returns `browserFallback` for TTS, uses local `mockEmbed` vectors, rejects scanned PDFs, and reports gateway limits and nested provider errors in plain language. If every image OCR route fails or returns no text, `extractText` reads the image locally with Tesseract on Node (`localOcr.ts`) before returning the combined error; the hosted Worker sets `LOCAL_OCR_AVAILABLE=false`, passes no local fallback, and returns only the gateway errors. The web app wraps photo OCR in `apps/web/src/lib/browserOcr.ts`: when `/api/ai/extract-text` fails, it dynamically imports `tesseract.js` and reads the photo in the browser (worker, WASM core, and English model come from jsDelivr once and are cached; large photos are scaled down, small ones scaled up with padding). Both `PhotoTextUpload` (quiz/deck generators) and Homework help use this fallback for photos and rendered scanned-PDF pages. Chat prompts add a style guide for short answers that lead with the point (`prompts.ts`) and include the 8 most recent messages. The daily-brief route keeps a per-user 10-minute in-memory cache. The OpenAI-compatible adapters share `chatApi.ts`, `parse.ts`, `speech.ts`, and `pdf.ts`. Browser OCR fallback is in `apps/web/src/lib/browserOcr.ts` (dynamic `tesseract.js` import, CDN worker/core/model, 90 s idle worker shutdown).

**`OpenAIProvider`** (`openai.ts`) uses the Chat Completions API for chat and JSON-structured tasks, Whisper for transcription, TTS for speech synthesis, embeddings for semantic search, and vision for images (with local `pdf-parse` extraction for text PDFs). Base URL, models, and key come from env vars so compatible gateways can be used.

Provider selection: `AI_PROVIDER=mock` forces the offline mock; `gemini`, `nvidia`, `openai`, and `free` (also `freeai`) force that provider. When `AI_PROVIDER` is unset, a set `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) selects Gemini, otherwise `NVIDIA_API_KEY` (or `NVIDIA_NIM_API_KEY`) selects NVIDIA, otherwise `OPENAI_API_KEY` selects OpenAI, otherwise the keyless Free AI provider runs when `FREE_AI_URL` is non-empty (the default), otherwise the mock runs. Setting `FREE_AI_URL=""` turns Free AI off; forcing `free` while it is off returns a clear setup error. When a provider is forced without its key, or `AI_PROVIDER` is unknown, an unavailable provider fails every AI call with a clear setup message; the app never silently falls back to mock or invents provider output. The provider summary (`aiProviderSummary()`) also reports `available` and `error`, so `/api/health`, `/api/auth/*`, the daily brief, and the UI can show a "not configured" state instead of presenting a missing-key provider as live. Note that the mock provider's failure modes are different from real models: the mock is deterministic and safe offline, while Gemini's free tier has rate limits, model-name churn, a 15 MB inline-file cap in this adapter (kept so base64 stays under 20 MB), and privacy terms that must be disclosed before student use. On the web side, read-aloud (`lib/utils.ts` `speak`) calls `POST /api/ai/tts` when `provider.mock` is false and `provider.available` is not false, plays the returned audio in chunks, and falls back to browser speech synthesis on any failure; the Reading page reader bypasses this to keep browser word-boundary highlighting.

### 5.2 Safety baseline

`ai/safety.ts` runs inside `services/ai.ts` before any provider call and before task dispatch:

1. Detect self-harm, harm-to-others, or emergency language with conservative regex sets.
2. Store an unresolved safety state for the user (also returned by `GET /api/ai/safety/state` at app start).
3. Return a warm, short message that names 988 (call/text, US), 911 for immediate danger, and the student's trusted contact if saved. It never discusses methods, never promises confidentiality, and never continues the study task.
4. The web client dispatches a `bb:crisis` event and renders a full-screen `SafetyGate`. The gate clears only after `POST /api/ai/safety/ack { safe: true }`.
5. If the student says they are not safe, urgent resources are shown first. Settings always exposes a "Get help now" card with the same resources.

### 5.3 Behavior rules (system prompts)

- Be honest about uncertainty; say what is not known.
- Give hints and guiding questions before full answers; never write graded work. Integrity mode is on by default and can be set in Settings, but the safety baseline cannot be disabled.
- Never invent citations, sources, ratings, or professor reviews. Citation lookup returns only cached/fetched metadata and shows missing fields as missing.
- Supportive, inclusive tone; ask at most one clarifying question at a time.
- Student notes, memories, and chat history are context; they are decrypted only for the request and never used to train anything.

---

## 6. Security and privacy

- **At rest:** note content, chat, AI memories, profile contact details, settings, module state, lecture transcripts/guides, calendar payloads, quiz/card/question payloads, and notifications are encrypted with libsodium `crypto_aead_xchacha20poly1305_ietf_encrypt`, stored as versioned envelopes. Passwords use scrypt with per-user salts.
- **Keys:** development reads/creates `data/dev.key`. With `NODE_ENV=production`, `DATA_ENCRYPTION_KEY` (64 hex chars or base64 of 32 bytes) is required or the server refuses to boot.
- **Sessions:** random tokens, only hashes stored; HTTP-only cookie and/or bearer token for API clients; logout revokes the session.
- **Access control:** every query filters by the authenticated `user_id`. Shared notes and feeds use unguessable tokens and are read-only unless comments are enabled.
- **Uploads:** stored under `data/uploads` with random names; size/type limits; lecture audio is streamed only to its owner.
- **Account deletion:** 7-day grace period with restore, then hard delete.
- **Export:** `GET /api/account/export` returns the student's data as JSON (decrypted for the owner).
- **HTTPS:** required in production (terminate TLS at the proxy); the PWA and cookies assume HTTPS outside localhost.

---

## 7. Frontend architecture

- **Routing:** `App.tsx` lazy-imports every page. Public routes: `/auth`, `/collab/:token`; everything else sits behind an auth gate inside `Shell` (sidebar on desktop, bottom tab bar + More on mobile, command palette, notifications).
- **State:** `AppContext` holds session, profile, settings (including `fun` Arcade customization), gamification, resolved theme, toasts, and the safety gate. `ArcadePage` is lazy-loaded at `/arcade`, supports `/arcade?deck=<id>&game=<id>` deep links, and runs games in `ArcadeGameHost` with a shared result screen. Page data is fetched with the small `useApi` hook. `api()` handles auth headers, offline GET caching in IndexedDB, an outbox for queued mutations, and converts safety blocks into `CrisisError`.
- **Appearance:** light/dark/system themes, custom accent color, dyslexia-friendly font (Lexend), text-size control, color-blind-safe status palette, reduced-motion support. All controls are labeled and keyboard reachable. CSS tokens live in `index.css`.
- **Offline:** the service worker precaches the app shell and static assets. GET responses are cached in IndexedDB for offline reading; mutations made offline are queued and replayed when online. A `packs` IndexedDB store holds saved deck and quiz packs for offline study; offline quiz attempts store local multiple-choice results and sync written answers for server grading later. AI actions, uploads, OCR, calendar feed import, and collab require a connection. Yjs persists the local collab doc in IndexedDB.
- **App updates:** `apps/web/src/lib/pwaUpdate.ts` registers `/sw.js` with `navigator.serviceWorker.register` instead of an injected script. `swUpdate.ts` checks for a new worker at once, every minute, and when the tab is focused, visible, or back online, and reloads the page once when a new worker takes control (the first worker that claims a new page does not reload). `staticCacheControl` in `apps/server/src/app.ts` gives content-hashed files under `/assets/` a one-year immutable cache and marks all other files, including `sw.js`, `index.html`, and the manifest, `no-cache`; the Sites Worker applies the same policy. The generated worker calls `skipWaiting()` and `clientsClaim()`, so a new deploy activates at once.
- **Push:** `apps/web/src/lib/push.ts` registers `/push-sw.js` through the Workbox worker (`importScripts`), converts the VAPID key, subscribes via `PushManager`, and posts the subscription to the API. `public/push-sw.js` handles `push` and `notificationclick`; Settings shows permission state, subscription count, and test buttons.
- **Media helpers:** `pdfText.ts` renders up to 10 PDF pages to JPEG with `pdfjs-dist`; `audioConvert.ts` decodes browser recordings/uploaded audio and encodes mono 16-bit WAV under the upload cap.
- **Accessibility:** semantic landmarks, skip link, visible focus rings, ARIA on dialogs/menus, 4.5:1 text contrast, 44px touch targets, keyboard shortcuts in study mode (1–4 to rate, Space to reveal), and no color-only status signals.
- **Design language:** editorial "ink and paper" style with an indigo accent, serif display headings, soft cards, and subtle motion. The Home dashboard is the daily brief; each module is a focused tool rather than a marketing page.

---

## 8. Collaboration room

`POST /api/notes/:id/share` creates a token and enables comments. Opening `/collab/:token` asks for a display name, then edits the note as plain text in a textarea. The page loads `GET /api/shared/:token`, polls it every 4 seconds for new text and comments, and saves edits with `PUT /api/shared/:token` after a 900 ms debounce (`saveSharedNoteText`); failed saves retry every 3 seconds and the status pill shows "Not saved — retrying…" until a save succeeds. The same HTTP path works on the Node server and the Freebuff Sites Worker (last write wins; no Yjs CRDT). Formatting, images, and math are not round-tripped in the room; the UI states this. Comments are stored separately and shown in the owner's editor.

---

## 9. Spaced repetition and domain logic

`packages/shared/src/scheduler.ts` implements an FSRS-inspired scheduler with public FSRS-4.5 default weights:

- New cards use initial stability/difficulty per rating; "Again" → 10 minutes, "Hard" → 6 hours, "Good" → 3 days, "Easy" → 8 days.
- Review cards compute retrievability from elapsed days and stability, then grow stability with a hard penalty / easy bonus, or shrink stability on a lapse (10-minute relearn step).
- Cram order prioritizes learning/relearning and low-stability cards without changing schedules.
- `grades.ts` computes weighted category grades with drop-lowest, "what do I need on the final", semester/cumulative GPA, and what-if GPA. Ungraded categories are not counted as zero.
- `schedule.ts` enumerates conflict-free section combinations honoring earliest/latest times, preferred days, maximum gaps, and walking time between buildings.
- `citations.ts` formats MLA 9, APA 7, Chicago notes-bibliography, and IEEE entries and lists missing/recommended fields.
- `food.ts` filters recipes by diet, equipment, and allergies, builds batch-aware meal plans and merged grocery lists (subtracting pantry stock by matching unit), and suggests recipes from fridge items. `recipeCatalog.ts` deterministically generates 136 diverse recipes (8–10 steps, 21 formats) from modular ingredients, sauces, cooking techniques, and step helpers in `recipeData.ts`, `recipeEngine.ts`, and `recipeFormatsA.ts`–`recipeFormatsD.ts`. Generation rejects near-duplicates: any two generated recipes share at most one of the five main components; obvious repeats inside one dish are skipped by the food-family list in `recipeData.ts` (for example, cucumber with cucumber slices, tomato sauce with cherry tomatoes, or peanut butter with crushed peanuts); and no two names are identical or differ by only one word. Inside each format the picker also spreads parts across dishes and prefers a fresh sauce first, so same-format dishes stay distinct. Generated ids come from the format and component ids, so they do not depend on generation order. `repairMealPlan()` cleans a saved plan against the current library: a slot whose recipe is gone is replaced with an unused recipe of the same meal type that fits the saved diet, allergy, and equipment rules (falling back to another eligible meal type when no same-meal recipe fits, matching plan generation), or removed when none fits. `getBuiltInRecipes()` enriches the 14 classics with prep/taste/serve/store guidance and caches the combined list of 150 recipes; ids and names are unique. Adulting guide data lives in `apps/web/src/data/adultingGuides.ts` (200 guides across 10 category files, 20 per category, 6 long steps each), and `LifeSkillsPage.tsx` adds them to the 4 core guides for 204 searchable guides. The profile school picker (`apps/web/src/components/SchoolPicker.tsx`) searches `apps/web/src/lib/schools.ts`, which indexes the 5,914 active U.S. institutions listed in IPEDS HD2024 (`apps/web/src/data/usSchools.json`: 50 states, DC, and territories; administrative offices excluded; search by name, nickname/acronym, common short forms such as "mt" for Mount, city, or state; custom names are still accepted). Schools that share a name (for example, Glendale Community College in AZ and CA) save as `Name — City, ST` so the profile keeps the chosen campus; unique names save as the plain name.
- `gamification.ts` defines XP levels, badges, and streak counting with freezes that bridge a missed day without adding credit.

---

## 10. Testing and operations

- **Unit tests** (`tests/unit`): Vitest covers scheduler behavior and purity, grade/GPA math, schedule constraints, citation output, food planning, gamification, safety detection/response copy, the Gemini adapter against a local fake Gemini HTTP server (request shapes, JSON parsing, TTS voice fallback and WAV wrapping, embeddings, transcription, OCR/PDF reading, speech scoring), the NVIDIA adapter against a local fake NIM HTTP server (thinking off, think-tag stripping, retry without optional fields, audio/vision data links, multipart TTS with 1800-character splitting, WAV joining, language/voice selection and chunk-format errors, `input_audio` transcription retry, `input_type` embeddings, scanned-PDF limitation), the free keyless adapter against a local fake HTTP server (no `Authorization` header, primary-to-backup fallback for chat and OCR, a 53-model/16-vision-route catalog across 8 gateways, 3-route racing with the first answer winning, skipping a gateway after a daily-limit 429 (including mid-request), cross-tier fallback when tier 0 is exhausted, OCR failover, 402 free-limit failover, hosted no-local-OCR error copy, hedged parallel fallback timing for chat and structured JSON, fallback when structured JSON cannot be parsed or a grading reply is missing a score or feedback, JSON retry without `response_format`, nested gateway errors and rate-limit/daily-limit copy, backup token budget, `audio_url`/`input_audio` transcription, local embeddings, browser-fallback TTS, scanned-PDF error, local OCR fallback when both vision gateways fail and when it returns no text or errors), the local OCR module (worker reset after a bad image, read and startup timeouts, queue order), the photo text combine/append helpers, the grading reply validation/retry helper (numeric string scores, score clamping and consistent verdicts, required essay rubric row, unusable rubric rows dropped, one retry, clear error after repeated incomplete replies), provider auto-selection rules including the free provider, the Arcade suite (`tests/unit/arcade.test.ts`: card adaptation, answer checking and variants, hints, scoring, pace config, starter pack and settings defaults, question builders for multiple-choice, typed, true/false, scramble and letter games, matching, bingo lines, tic-tac-toe rival logic, progress normalization, and game XP helpers), and the added feature suite (`tests/unit/features.test.ts`: auth tokens/email outbox and HTTPS email sending, AI usage quota and limits, `.ics` parsing/import/study blocks and feed URL safety, note versions/restore, timed exam selection, Web Push encryption and VAPID signing, the real sender posting an encrypted record, push endpoint checks, private/public network address filtering, quiet hours, push dedupe and 410 cleanup, WAV encoding, and PDF page range helpers; `features.test.ts` also covers Sites Worker password hashing, including the 100,000-iteration PBKDF2 cap) (226 tests across 17 files, including the 150-recipe catalog checks and saved-plan repair tests in `core.test.ts` and the adulting-guide and U.S. school directory checks in `content.test.ts`; all passing on 2026-12-21).
- **E2E tests** (`tests/e2e`): Playwright covers the five original core flows in `app.spec.ts` (note → cards → study; meal plan; demo lecture pipeline; safety gate; several photos → deck + quiz) and eleven feature flows in `features.spec.ts` (auth reset/verify + AI meter + push controls; note history/restore; `.ics` import; timed exam + study plan; 11-page scanned PDF → 10 rendered JPEGs → OCR + warning; fake-mic recording → RIFF/WAVE upload; offline deck/quiz packs with local MC grading and sync; AI Buddy Stop/Try again with a delayed reply; recipe search/filter/sort/paging plus guide search/category/open/paging; iPhone-size 390×844 and Android-size 412×915 Chromium emulation checks). They run against the seeded mock server. Current result (2026-12-20): before the guide library grew from 104 to 204 guides, all 16 tests passed together in headless Chromium with the mock provider on a freshly seeded mock server on port 3011 (16/16, 1.2 min); the E2E spec has been updated for 204 guides and 150 recipes but was not rerun after those changes. The unit suite has 226 passing tests across 17 files (including `tests/unit/content.test.ts` for the 200 adulting guides and the 5,914-school U.S. directory, recipe catalog and saved-plan repair tests in `tests/unit/core.test.ts`, pool racing, cooldown, cross-tier fallback, OCR failover, and hedged fallback tests in `tests/unit/free.test.ts`, and the Sites Worker PBKDF2 cap and hash round-trip tests in `tests/unit/features.test.ts`). Real iPhone Safari, real Android Chrome, real mail delivery, real push endpoint delivery, and the real Gemini, NVIDIA, OpenAI, and keyless Free AI providers are not covered by these specs (Free AI is checked by the separate live QA scripts `scripts/qa/smoke-free.mjs`, 12/12 on 2026-12-20 after the rebuild, and `scripts/qa/ui-free-check.mjs`, 24/24 in the earlier 2026-12-20 UI run).
- **Seed:** `npm run seed` recreates `data/bluebook.sqlite` and demo account `demo@bluebook.app` / `bluebook123` with a sample semester (courses, grades, calendar, notes, meal plan, focus sessions, and campus/career data). Lectures, decks, quizzes, review history, and XP/streak history are not seeded; they start empty.
- **Build:** `npm run build` typechecks the whole workspace, builds the PWA to `apps/web/dist`, and bundles the Freebuff Sites Worker to `apps/web/dist-worker/worker/index.js`. The Node server serves `apps/web/dist` with SPA fallback, so Node production is one process plus `data/`; Sites uploads `apps/web/dist` as assets and the bundled Worker as its one ESM module using `freebuff-site.json`.
- **Environment:** `PORT`, `HOST`, `DATA_DIR`, `DB_PATH`, `NODE_ENV`, `AI_PROVIDER`, `FREE_AI_URL`, `FREE_AI_CHAT_MODELS` (legacy `FREE_AI_CHAT_MODEL`), `FREE_AI_VISION_MODELS` (legacy `FREE_AI_VISION_MODEL`), `FREE_AI_BACKUP_URL`, `FREE_AI_BACKUP_CHAT_MODELS` (legacy `FREE_AI_BACKUP_CHAT_MODEL`), `FREE_AI_BACKUP_VISION_MODELS` (legacy `FREE_AI_BACKUP_VISION_MODEL`), `FREE_AI_EXTRA_GATEWAYS`, `FREE_AI_TRANSCRIBE_URL`, `FREE_AI_TRANSCRIBE_MODEL`, `GEMINI_API_KEY`, `GEMINI_BASE_URL`, `GEMINI_CHAT_MODEL`, `GEMINI_TRANSCRIBE_MODEL`, `GEMINI_TTS_MODEL`, `GEMINI_TTS_VOICE`, `GEMINI_EMBEDDING_MODEL`, `GEMINI_EMBEDDING_DIMENSIONS`, `NVIDIA_API_KEY`, `NVIDIA_BASE_URL`, `NVIDIA_CHAT_MODEL`, `NVIDIA_VISION_MODEL`, `NVIDIA_TRANSCRIBE_MODEL`, `NVIDIA_TTS_URL`, `NVIDIA_TTS_VOICE`, `NVIDIA_TTS_LANGUAGE`, `NVIDIA_TTS_VOICES`, `NVIDIA_EMBEDDING_MODEL`, `NVIDIA_EMBEDDING_DIMENSIONS`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_CHAT_MODEL`, `OPENAI_TRANSCRIBE_MODEL`, `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE`, `OPENAI_EMBEDDING_MODEL`, `PUBLIC_URL`, `DATA_ENCRYPTION_KEY`, `AI_DAILY_LIMIT`, `RESEND_API_KEY`, `EMAIL_API_KEY`, `EMAIL_API_URL`, `EMAIL_FROM`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- **Backups:** stop writes or copy `data/bluebook.sqlite` (SQLite) plus `data/uploads`; the encryption key must be backed up separately. Losing the key makes encrypted fields unrecoverable.
