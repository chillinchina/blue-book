# Blue Book

A complete, mobile-first, installable study and campus-life PWA for college students: notes that become flashcards and quizzes, spaced-repetition review, lecture transcripts and study guides, planning and calendar, grades and GPA, cheap meal plans, focus sessions, writing and reading help, a personal AI tutor (with integrity mode), language practice, career prep, campus life, a flashcard Arcade with ten learning games, and more.

- **Frontend:** React + TypeScript + Tailwind + Vite PWA (`apps/web`)
- **Backend:** Node + TypeScript REST API + SQLite + libsodium encryption (`apps/server`)
- **Shared logic:** scheduler, grades, schedule builder, citations, food planner, gamification (`packages/shared`)
- **AI:** one `AIProvider` interface with a built-in deterministic **mock** provider, a **Google Gemini** adapter (works with a free AI Studio key) and an **OpenAI** adapter for real use

> Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, API routes, and AI design, and [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) for what is mocked, limited, or not yet verified.

---

## Quick start (live AI, no keys needed)

Requirements: **Node.js 24.22.1** (pinned in [`.node-version`](.node-version); see `render.yaml`) and **npm 10+**. Works on macOS, Linux, and Windows (WSL recommended on Windows).

```bash
# 1. Install workspace dependencies from the lockfile
npm install

# 2. Create the database and demo account (demo@bluebook.app / bluebook123)
npm run seed

# 3. Start API + web dev server together
npm run dev
```

Open the printed web address (by default the API is on `http://localhost:3000` and Vite proxies `/api` to it). On the login page click **"Just looking? Open the demo account"**, or register your own account. Guest mode is available from the same page.

With no keys set, Blue Book selects its **Free AI** provider automatically. It uses public keyless gateways (see [Free AI with no key](#free-ai-with-no-key-default)). For a fully offline run with the deterministic mock, start with `AI_PROVIDER=mock`.

To try the production build locally:

```bash
npm run build
# Development mode (uses data/dev.key automatically):
npm start            # listens on http://localhost:3000

# Production mode (requires a stable encryption key):
DATA_ENCRYPTION_KEY=$(openssl rand -hex 32) NODE_ENV=production PUBLIC_URL=https://your.domain npm start
```

`npm start` runs the compiled API + PWA on one port; open `http://localhost:3000`.

### Demo account

`seed` creates `demo@bluebook.app` with password `bluebook123`, a sample semester with notes, courses and grades, calendar events, a meal plan, and focus, campus, and career sample data. Lectures, flashcards, quizzes, and review history start empty; create them from a note or run the demo lecture. Re-running `npm run seed` wipes `data/bluebook.sqlite` and starts fresh. **Never run seed against production data.**

---

## Environment variables

Create a `.env` file in the repository root if you want to override defaults (the server loads it with `dotenv`).

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3000` | API / production web port |
| `HOST` | `0.0.0.0` | Bind address |
| `NODE_ENV` | `development` | `production` enforces `DATA_ENCRYPTION_KEY` and secure cookies |
| `DATA_DIR` | `data` | SQLite, uploads, and dev key live here |
| `DB_PATH` | `data/bluebook.sqlite` | Optional explicit SQLite path |
| `DATA_ENCRYPTION_KEY` | — | **Required in production.** 32 bytes as 64 hex chars (`openssl rand -hex 32`) or base64. Development generates/reads `data/dev.key` when unset |
| `AI_PROVIDER` | auto | `gemini`, `nvidia`, `openai`, `free`, `mock`, or unset. Unset picks Gemini when `GEMINI_API_KEY` is set, then NVIDIA when `NVIDIA_API_KEY` is set, then OpenAI when `OPENAI_API_KEY` is set, then the keyless Free AI provider. `mock` runs only when forced or when `FREE_AI_URL` is empty and no key is set |
| `FREE_AI_URL` | `https://api.free.ai/v1` | Primary keyless gateway (Free.ai's OpenAI-compatible API, free Qwen engine). An empty string turns Free AI off |
| `FREE_AI_CHAT_MODELS` | 12 Free.ai models (see Free AI section) | Comma-separated chat and structured JSON models on `FREE_AI_URL`; the legacy singular `FREE_AI_CHAT_MODEL` is still accepted |
| `FREE_AI_VISION_MODELS` | `qwen-vl,qwen25-vl` | Comma-separated image OCR models on `FREE_AI_URL`; legacy `FREE_AI_VISION_MODEL` is still accepted |
| `FREE_AI_BACKUP_URL` | `https://ai-gateway.kilo.ai/api/v1` | Backup keyless gateway (Kilo AI Gateway). An empty string disables its routes |
| `FREE_AI_BACKUP_CHAT_MODELS` | 6 Kilo models (see Free AI section) | Comma-separated chat and structured JSON models on `FREE_AI_BACKUP_URL`; legacy `FREE_AI_BACKUP_CHAT_MODEL` is still accepted |
| `FREE_AI_BACKUP_VISION_MODELS` | 3 Kilo vision models (see Free AI section) | Comma-separated image OCR models on `FREE_AI_BACKUP_URL`; an empty string skips them. Legacy `FREE_AI_BACKUP_VISION_MODEL` is still accepted |
| `FREE_AI_EXTRA_GATEWAYS` | `grex,blockrun,ovh,vlmrun,apiaifree,pollinations` | Comma-separated extra keyless gateways from that list; an empty string disables all six |
| `FREE_AI_TRANSCRIBE_URL` | `https://ai-gateway.kilo.ai/api/v1` | Keyless audio transcription gateway |
| `FREE_AI_TRANSCRIBE_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | Free AI audio transcription model |
| `GEMINI_API_KEY` | — | Free key from Google AI Studio (https://aistudio.google.com/apikey). Also accepts `GOOGLE_API_KEY` |
| `GEMINI_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta` | Override for tests or proxies |
| `GEMINI_CHAT_MODEL` | `gemini-3.5-flash-lite` | Chat, structured JSON, OCR and audio transcription |
| `GEMINI_TRANSCRIBE_MODEL` | chat model | Optional separate transcription model |
| `GEMINI_TTS_MODEL` | `gemini-3.8-flash-lite-tts` | Read-aloud / speech synthesis |
| `GEMINI_TTS_VOICE` | `Kore` | TTS voice name |
| `GEMINI_EMBEDDING_MODEL` | `gemini-embedding-001` | "Ask your notes" semantic search |
| `GEMINI_EMBEDDING_DIMENSIONS` | `768` | Vector size; `0` omits `outputDimensionality` |
| `NVIDIA_API_KEY` | — | Free key from NVIDIA build.nvidia.com (https://build.nvidia.com/settings/api-keys). Also accepts `NVIDIA_NIM_API_KEY` |
| `NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | OpenAI-compatible NIM base URL; override for tests or proxies |
| `NVIDIA_CHAT_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` | Chat and structured JSON tasks |
| `NVIDIA_VISION_MODEL` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Image OCR and audio transcription |
| `NVIDIA_TRANSCRIBE_MODEL` | vision model | Optional separate transcription model |
| `NVIDIA_TTS_URL` | hosted Magpie function URL | Base URL of the hosted Magpie TTS function, without `/v1/audio` |
| `NVIDIA_TTS_VOICE` | `Magpie-Multilingual.EN-US.Aria` | Magpie voice name; an empty string uses the model default |
| `NVIDIA_TTS_LANGUAGE` | `en-US` | BCP-47 language for Magpie TTS |
| `NVIDIA_TTS_VOICES` | *(empty)* | Extra Magpie voices per language, e.g. `es-US=Magpie-Multilingual.ES-US.<voice>,fr-FR=...`. List voices with `GET $NVIDIA_TTS_URL/v1/audio/list_voices`. Languages without a voice use browser speech |
| `NVIDIA_EMBEDDING_MODEL` | `nvidia/nemotron-3.5-embed-8b` | "Ask your notes" semantic search |
| `NVIDIA_EMBEDDING_DIMENSIONS` | `1024` | Vector size (1–4096); `0` uses the native 4096. Stored notes use `input_type=passage`, searches use `query` |
| `OPENAI_API_KEY` | — | Used when `AI_PROVIDER=openai`, or alone when `AI_PROVIDER` is unset and no Gemini or NVIDIA key is set |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For compatible gateways/proxies |
| `OPENAI_CHAT_MODEL` | `gpt-4o-mini` | Chat + structured JSON tasks |
| `OPENAI_TRANSCRIBE_MODEL` | `whisper-1` | Audio/video transcription |
| `OPENAI_TTS_MODEL` | `gpt-4o-mini-tts` | Speech synthesis |
| `OPENAI_TTS_VOICE` | `alloy` | TTS voice |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | Semantic search / "Ask your notes" |
| `PUBLIC_URL` | `RENDER_EXTERNAL_URL` or request origin | Public origin used in share links, calendar feed URLs, and reminders, e.g. `https://bluebook.example.com`. On Render, `RENDER_EXTERNAL_URL` is used automatically when `PUBLIC_URL` is unset |
| `AI_DAILY_LIMIT` | `0` | Daily AI requests per account, reset at UTC midnight. `0` (the default) means no daily limit. AI route calls count (chat, structured tasks, grading, transcription, OCR, read-aloud TTS, speech scoring, daily brief); note embeddings are not counted. Students see their use in Settings → AI & memory → Daily AI use |
| `RESEND_API_KEY` | — | Email sender key for password reset and email verification (Resend-compatible HTTPS API). `EMAIL_API_KEY` is accepted as an alias. When unset, messages are saved encrypted in `email_outbox` and logged; no email is delivered, and development servers show the link in the UI. Production servers need `PUBLIC_URL` (or `RENDER_EXTERNAL_URL`) before account emails can be sent |
| `EMAIL_API_URL` | `https://api.resend.com/emails` | HTTPS endpoint for the email sender (Resend-compatible JSON `{from, to, subject, text, html}`) |
| `EMAIL_FROM` | `Blue Book <noreply@bluebook.app>` | From address on verification and password reset emails. Use a verified sender domain with your email provider |
| `VAPID_PUBLIC_KEY` | generated once in `DATA_DIR/vapid.json` | Web Push application server public key (base64url, 65 bytes). Set a stable pair in production and keep it across deploys |
| `VAPID_PRIVATE_KEY` | generated once in `DATA_DIR/vapid.json` | Web Push private key (base64url, 32 bytes). Never commit it; back it up with `DATA_DIR` |
| `VAPID_SUBJECT` | `mailto:admin@bluebook.app` | Contact URI sent in the VAPID JWT (`sub` claim). Use a real monitored address in production |

### Free AI with no key (default)

With no API key set, Blue Book runs a live **Free AI** provider (`free`) that calls public gateways without any key. It races up to 3 routes at once with a short stagger, remembers recent failures in memory, and spreads calls across gateways so one gateway's limit does not stop the app:

- **Chat and all structured tasks:** a catalog of 53 chat routes across 8 free gateways. By default the pool includes Free.ai (`https://api.free.ai/v1`, 12 models: `auto-fast`, `qwen7b`, `auto-chat`, `qwen3-8b`, `mistral`, coders, `auto`, and reasoning models), Kilo AI Gateway (6 models such as `upstage/solar-mini-4-5-free` and `kilo-auto/free`), GrexLabs (15 models), OVHcloud (8 models), BlockRun (9 models), VLM Run (`qwen/qwen3.5-0.8b`), apiaifree (`free-ai`), and Pollinations (`openai-fast`). No `Authorization` header or key is sent. The pool rotates gateways and models between calls; each call starts its first route at once, then starts another route after 140 ms (chat) or 220 ms (structured JSON) while the earlier routes are still silent, up to 3 at the same time and 12 routes per request (at least one slot is kept for each fallback tier). The first valid reply wins and the other requests are cancelled. A route that fails starts the next route at once. After a route fails, Blue Book cools it down for a while: 10 minutes for a daily-limit 429 (the whole gateway is skipped), 60 seconds for another 429 (or the whole VLM Run gateway), 50 seconds for Pollinations' 402 free limit, 20 seconds for a 5xx error, 15 seconds for a network error or timeout, 10 minutes for a 400/401/403/404/422, and 20 seconds for invalid JSON or an incomplete reply. Cooling routes are tried only after healthy routes. Timeouts are 12–30 s per chat route and 20–45 s per structured route, with a 36 s chat limit and 62 s structured limit for the whole request. Chat prompts ask for short, scannable answers that lead with the point, use up to 900 output tokens, and send the 8 most recent messages for context.
- **Image OCR:** 16 image readers across Free.ai (`qwen-vl`, `qwen25-vl`), VLM Run OCR models (`lightonocr-3-4b`, `paddleocr-vl-1.8`, `dots.mocr`), OVHcloud (`Qwen2.5-VL-72B-Instruct`, `nemotron3-omni-30b`, `qwen3-vl-30b-a3b`), Kilo AI Gateway (`nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `openrouter/free`), and BlockRun. The pool starts an OCR route at once and adds the next route after 90 ms while earlier routes are silent, so a 0.1–0.2 s OCR reader can win without waiting for a slower vision model. If every vision route fails or returns no text, a Tesseract engine reads the photo instead: Node servers use local Tesseract (`tesseract.js`, English model cached in `data/ocr`), and the web app falls back to Tesseract.js in the browser (dynamic import; worker, WASM core, and English model load from jsDelivr on first use and are cached by the browser, so the first fallback needs a connection). This reads PNG, JPG, and WebP images and handles clear printed English text; HEIC and other formats need conversion when all routes are down. The first Node OCR run downloads the English model (about 5 MB). The same OCR route powers the photo upload in the quiz generator, the new-deck generator, the add-to-deck generator, and Homework help. A student can pick several photos at once (up to 10 per selection, up to 25 MB each) or add more in later batches; Blue Book reads them one at a time and joins their text in order. If one photo fails, the error names that file and the text from the other photos is kept. Reading can be stopped partway, and a Clear text button empties the box.
- **Audio transcription and speech scoring:** Kilo's free route of NVIDIA Nemotron 3 Nano Omni (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`), because Free.ai's free engine does not take audio input. WAV and MP3 are preferred; other formats get a clear convert-to-MP3/WAV hint. Files are sent inline and capped at 15 MB.
- **Without a key:** read-aloud uses browser voices instead of server speech; "Ask your notes" uses a local hashed keyword embedding (the same as the mock provider, so it is basic keyword ranking); scanned PDFs with no selectable text return a clear error (text PDFs still work through local `unpdf` extraction).
- **Limits:** Blue Book itself has no daily AI limit by default (`AI_DAILY_LIMIT=0`; set a positive number to add a per-account cap). Each public gateway still has its own allowance counted per IP address: Free.ai has an unpublished daily allowance for anonymous requests; Kilo allows roughly 200 requests per hour; VLM Run allows 10 per minute, 30 per hour, and 100 per day; OVHcloud allows about 2 requests per minute per model for anonymous calls; apiaifree advertises 10,000 requests per day; Pollinations allows 1 reply every 45 seconds per network; GrexLabs advertises fair use without a hard daily number; BlockRun free models often answer 429 "capacity exhausted". On a deployed server every user shares these per-IP allowances, so the pool spreads requests and cools down a gateway after a limit; if every route fails, the error explains the gateway messages. Gateways can change or go offline without notice; override the `FREE_AI_*` variables or add a keyed provider.
- **Privacy:** prompts and images can go to Free.ai (Muddy Holdings LLC), Kilo AI Gateway, GrexLabs, BlockRun, OVHcloud, VLM Run, apiaifree, or Pollinations; audio goes to Kilo AI Gateway and its upstream model providers. Free routes may log prompts to improve their models. Tesseract reads an image only when every vision route fails: locally on the Node server, or in the browser on the hosted web version. The browser fallback downloads its worker, WASM core, and English model from jsDelivr (a CDN) once and then reuses the browser cache. It runs in the web app; direct API clients on the hosted version use only the server vision pool. Do not send sensitive student data. Add your own Gemini or NVIDIA key for a known data policy, or use `AI_PROVIDER=mock` for offline use.
- **Live checks (2026-12-21):** the default catalog holds 53 chat routes and 16 vision routes across 8 gateways. Earlier direct probes got working replies from routes on all 8 gateways; some OVHcloud and BlockRun models often answer 429 or capacity errors, so they act as extra fallback routes. A pool check with no keys returned "4" to 2+2 in 0.67 s, a green-leaves answer in 1.1 s, two valid flashcard JSON cards in 2.0 s, and image OCR of a test PNG in 138–212 ms through VLM Run OCR models while Free.ai and Kilo were busy or rate-limited. Earlier 2026-12-19/20 checks verified chat, structured tasks, transcription, local OCR, and the web UI through Free.ai and Kilo. After the 2026-12-21 production deploy, the live Worker answered chat in about 2 s, flashcards in 2.4 s, and reported no daily AI limit, while its server OCR route still returned 502 because VLM Run rated the shared Cloudflare IP (429). In the live production app, the server OCR call returned 502 and the in-browser Tesseract fallback read the test PNG as HELLO 42 in about 2.8 s total; with the server route forced to 502 in the cloud browser, the fallback took about 0.7–1.2 s. Direct API clients on the hosted version use only the server vision pool. Free gateway IDs and limits can change; override the `FREE_AI_*` variables if a default stops working.

### Using your own provider key (Gemini free tier, NVIDIA Nemotron free tier, or OpenAI)

1. Get a free key: Gemini at <https://aistudio.google.com/apikey> (Google account required), or NVIDIA at <https://build.nvidia.com/settings/api-keys> (free NVIDIA Developer account; the key starts with `nvapi-`).
2. Add it to the server environment. Never put keys in the browser, in git, or in chat:

   ```bash
   # .env — use one key line
   GEMINI_API_KEY=your-key-here
   # or
   NVIDIA_API_KEY=your-key-here
   # optional: force a provider (gemini, nvidia, openai, free, or mock)
   AI_PROVIDER=nvidia
   PUBLIC_URL=http://localhost:3000
   ```

3. Restart the server. With `AI_PROVIDER` unset, Blue Book selects Gemini when `GEMINI_API_KEY` is set, then NVIDIA when `NVIDIA_API_KEY` is set, then OpenAI when `OPENAI_API_KEY` is set, then the keyless Free AI provider when it is enabled (`FREE_AI_URL` non-empty, the default), and the mock provider only when Free AI is turned off. Set `AI_PROVIDER=gemini`, `nvidia`, `openai`, `free`, or `mock` to force one (for example `AI_PROVIDER=mock` for offline demos and tests).
4. Open **Settings → AI & memory** or `GET /api/health` to confirm the active provider and model.

Every AI feature uses the same provider: AI Buddy chat, the daily brief, flashcards, quizzes and grading, study guides, summaries, outlines, concept maps, homework help, writing and career feedback, emails, reading help, advisor questions, syllabus and degree-audit parsing, lecture transcription, OCR/document reading, speech scoring, read-aloud (TTS), and "Ask your notes" embeddings. If a provider is forced but its key is missing, AI routes return a clear configuration error instead of falling back silently.

Gemini notes:

- Default model IDs live in the `GEMINI_*` variables above. Google renames and retires models; check the current model list in Google's docs and override the variables if a default is rejected.
- Audio, image, and PDF files are sent inline. The adapter caps raw files at 15 MB so the base64 request stays under the 20 MB inline limit (newer Gemini models accept larger inline payloads, but the cap keeps the older limit safe). Larger lecture recordings need a smaller file or `AI_PROVIDER=openai` (Whisper accepts up to 25 MB). Scanned PDFs without selectable text are read by Gemini as documents.
- Read-aloud: with a live provider, the shared read-aloud button (AI Buddy replies, flashcards and study cards, lecture transcripts, language phrases) calls `POST /api/ai/tts` and plays the returned WAV audio. Long text is split into chunks under the route's 4000-character limit, and each request carries the text language (`language`, for example `es-ES` on language pages). The `speed` value is sent for compatibility, but Gemini TTS does not use it. If the TTS call or playback fails, read-aloud falls back to browser voices. The Reading page's word-highlighting reader still uses browser voices directly because server audio has no word timings.
- **Free-tier privacy:** Google's free Gemini tier may use what you send to improve Google products, and human reviewers may read it. It is only offered to users 18 and older, and it is not available in the EEA, UK, or Switzerland. Do not send private student records, health data, or anything you would not give Google. For under-18 users or sensitive data, stay on the mock provider, use a paid Gemini tier, or use a provider with suitable terms, and publish a privacy notice before launch.
- Live Gemini calls were not tested against Google's service in this build because no key was available. The adapter and the full AI route flow were tested against a local fake Gemini server. Test each AI feature with your own key before launch (see `docs/KNOWN_LIMITATIONS.md`).

NVIDIA Nemotron notes (free NIM trial at build.nvidia.com):

- The adapter calls the OpenAI-compatible NIM API at `https://integrate.api.nvidia.com/v1` with `Authorization: Bearer $NVIDIA_API_KEY`. Chat and structured JSON tasks use `nvidia/nemotron-3.5-lightning-30b-a3b`. Image OCR and audio transcription use the multimodal `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`, and "Ask your notes" uses `nvidia/nemotron-3.5-embed-8b` (1024-dimension vectors, with `input_type` set to `passage` for stored notes and `query` for searches).
- Thinking is turned off on every call (`chat_template_kwargs.enable_thinking=false`) so answers are faster and JSON stays clean. Any think-tag text or `reasoning_content` is stripped before parsing. If the gateway rejects the optional fields, the adapter retries once without them.
- Read-aloud uses NVIDIA's hosted Magpie TTS function (`magpie-tts-multilingual`). Magpie takes at most 2000 characters per request, so the adapter splits longer text into 1800-character pieces and joins the WAV audio. Each request carries the text language: `en-US` (or `NVIDIA_TTS_LANGUAGE`) uses `NVIDIA_TTS_VOICE`; other languages Magpie speaks (`es-US`, `fr-FR`, `de-DE`, `it-IT`, `ja-JP`, `ko-KR`, `zh-CN`, `vi-VN`, `hi-IN`, `ar-XA`, `pt-BR`) need a voice mapped in `NVIDIA_TTS_VOICES`, and languages with no voice use browser speech. The `speed` value is not sent. If TTS fails, read-aloud falls back to browser voices.
- Audio transcription accepts WAV and MP3 audio. For WAV or MP3 the adapter sends an `audio_url` data link and retries once with the OpenAI-style `input_audio` part if the gateway rejects that shape. Browser recordings in WebM or MP4 may be rejected; when a request fails for another format, the error asks the student to convert the file to MP3 or WAV. Files are sent inline and capped at 15 MB. Scanned PDFs without selectable text are not supported by the NIM chat API (text PDFs still work through local `pdf-parse`); use page photos or switch to Gemini for scanned PDFs.
- **Free-trial limits and privacy:** the NVIDIA free tier is for prototyping and evaluation, with rate limits (NVIDIA lists up to 40 requests per minute for most models and no per-token billing). NVIDIA's API Trial Terms allow it to record prompts and outputs to improve its products, so do not send sensitive student data. Review the current terms and publish a privacy notice before launch.
- Live NVIDIA calls were not tested against NVIDIA's service in this build because no NVIDIA key was available. The adapter and every AI route were tested against a local fake NIM server (`scripts/qa/fake-nvidia.mjs` and `scripts/qa/smoke-nvidia.mjs`). Model IDs and default voices on build.nvidia.com can change; override the `NVIDIA_*` variables if a default is rejected.

OpenAI works the same way with `OPENAI_API_KEY` (optionally `AI_PROVIDER=openai`) and the `OPENAI_*` variables in the table. `OPENAI_BASE_URL` accepts OpenAI-compatible gateways.

**Never commit `.env`, `data/dev.key`, or a production `DATA_ENCRYPTION_KEY`.** Back up the production key separately from the database; without it, encrypted notes and personal data cannot be recovered.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs API (tsx watch) and Vite dev server together |
| `npm run dev:server` / `npm run dev:web` | Run one side only |
| `npm run build` | Typechecks all workspaces, then builds the PWA into `apps/web/dist` |
| `npm start` | Runs the API serving the built PWA (sets `NODE_ENV=production`) |
| `npm run typecheck` | `tsc --noEmit` across web, server, and shared |
| `npm run seed` | Rebuilds the database and demo account |
| `npm test` | Vitest unit tests (scheduler, grades/GPA, schedule, citations, food, gamification, safety, provider selection, the free keyless, Gemini, and NVIDIA adapters) |
| `npm run test:e2e` | Playwright end-to-end tests (see below) |

The profile school list (`apps/web/src/data/usSchools.json`, 5,914 schools) is generated from the federal IPEDS Institutional Characteristics directory (HD2024, 2024-25 collection): download `https://nces.ed.gov/ipeds/datacenter/data/HD2024.zip`, unzip it, and run `node scripts/build-us-schools.mjs HD2024.csv`. The generator keeps every active institution listed in that file for the 50 states, DC, and the U.S. territories except administrative/system offices, plus a few common nicknames IPEDS does not list (see `EXTRA_ALIASES` in the script).

### Tests

```bash
# Unit tests (no server or browser needed)
npm test

# End-to-end tests (the specs expect the mock provider; force it so no live AI calls are made)
npm run seed
DATA_ENCRYPTION_KEY= npm run build
AI_PROVIDER=mock npx tsx apps/server/src/index.ts &   # or: AI_PROVIDER=mock npm run dev:server; wait for /api/health
npx playwright install chromium          # first time only
# On a bare Linux machine, also install browser libraries:
#   sudo npx playwright install-deps chromium
npm run test:e2e
```

E2E tests run against `E2E_BASE_URL` (default `http://localhost:3000`) with the mock provider and the seeded demo account; the commands above set `AI_PROVIDER=mock` because with no keys the server would otherwise use the keyless Free AI gateways. They cover:

1. Sign in → create a note → generate flashcards → study and rate cards
2. Meal plan generation
3. Demo lecture → transcript, study guide, linked deck, quiz, and review reminder
4. Safety gate: crisis message is paused, shows 988/911, resumes only after "I'm safe right now — continue"
5. Several photos at once → combined text → flashcard deck and quiz (with an unreadable photo, an invalid file, a second batch, more than 10 photos, the add-to-deck Photos tab, and Clear text)

Because tests mutate the demo account, run `npm run seed` before a clean run. `tests/e2e/app.spec.ts` has the five original core-flow tests; `tests/e2e/features.spec.ts` adds eleven tests for email verification/password reset, the AI usage meter and push controls, note history/restore, `.ics` import, timed exam, scanned PDF OCR, recorded WAV conversion, offline study and sync, AI Buddy Stop/Try again with a delayed reply, recipe library and adulting guide search/filter/paging, and two phone-size Chromium emulation passes (390×844 iPhone-size and 412×915 Android-size). **Current result (2026-12-23, after the 100-feature tool hubs and page upgrades were added):** the unit suite has 539 passing tests across 28 files (`npx vitest run`), including college-life helper tests (date keys, kickstart prompt focus and rotation, to-do sorting, attendance limits, budget summaries, scholarship deadlines, reading progress, habit streaks, exam-plan weighting, and sleep hours and weekly summary), new hub helper tests (leave-by and laundry timers, chore rota and checklists, practice-exam grading, retest scheduling, PPTX ZIP/XML text extraction, catch-up plans, citations, paraphrase similarity, free-time overlap, birthday rollover, receipt parsing, bill splitting, unit prices, offer scoring, work-vs-class conflicts, mood trends, breathing phases, night-out safety timing, syllabus date parsing, share-param parsing, digest preview, backup due dates, next-quiz need, grade forecast, reading time and pace), service worker update checks and static cache header checks, the 150-recipe catalog checks (uniqueness, step length, ingredient amounts, diet/equipment/allergy safety, copy and same-format sauce variety, saved-plan repair, and grocery list), adulting-guide content checks (200 guides, 10 categories, 6 long steps each, crisis and disclaimer copy), U.S. school directory checks (5,914 schools covering all states and DC, search by name/nickname/city/state, custom-value handling), free-provider pool tests (53 chat models and 16 image readers across 8 gateways, 3-route racing, gateway cooldown skip, cross-tier fallback, OCR failover, 402 limit failover, hosted no-local-OCR error copy, and hedged fallback timing), Sites Worker password hashing (the 100,000-iteration PBKDF2 cap and hash round-trip), and the existing auth, AI quota, ICS, note version, timed exam, push, WAV, and PDF tests. The E2E spec was updated for 204 guides and 150 recipes but was not rerun after those changes, and the new college-life pages and tool hubs are not in the E2E suite; the last full Playwright run before them passed 16/16 in headless Chromium with the mock provider on a freshly seeded mock server on port 3011 (1.2 min). Only Chromium with the mock provider was tested; the phone-size runs emulate viewport, touch, and user agent in Chromium. Real iPhone Safari, real Android Chrome, real mail delivery, real push service delivery, and the real Gemini, NVIDIA, and OpenAI providers were not tested (Free AI is checked by the separate live QA scripts below). In the build sandbox (Ubuntu 24.04, no root), the missing Chromium system libraries and fonts were extracted from Ubuntu packages into a local folder and loaded with `LD_LIBRARY_PATH` and `FONTCONFIG_FILE`; on a normal Linux machine use `sudo npx playwright install-deps chromium` instead. See `docs/KNOWN_LIMITATIONS.md` §6.

To exercise every AI route without a real key, run the server against the local fake Gemini endpoint in `scripts/qa/fake-gemini.mjs` and check it with `scripts/qa/smoke-gemini.mjs` (chat, roleplay, daily brief, all 23 structured task types, TTS, speech scoring, OCR, scanned PDF, note embeddings and re-embedding, deck generation, quiz generation and short-answer/essay grading, lecture pipeline, syllabus parsing). The same flow exists for NVIDIA in `scripts/qa/fake-nvidia.mjs` and `scripts/qa/smoke-nvidia.mjs` (wrapped think-tag replies, chunked TTS, `input_type` embeddings, the scanned-PDF limitation, and every AI route; 52 calls, all pass). Clicking **Listen** on an AI Buddy reply in headless Chromium was also checked against both fake endpoints with `scripts/qa/tts-ui-check.mjs` (set `EXPECT_REPLY` and `EXPECT_PROVIDER` for the NVIDIA fake): it called `/api/ai/tts`, played the returned WAV, and did not use browser speech. These prove the wiring, not live Gemini or NVIDIA behavior; test with your own key before launch. Free AI (no key) was additionally checked live from the build server with `scripts/qa/smoke-free.mjs` (API smoke: health, login, tutor chat, flashcards, daily brief, quiz generation (with the `photo` source) and open-answer grading, TTS fallback, optionally OCR with `OCR_IMAGE`, and a corrupt-image upload that must fail cleanly) and `scripts/qa/ui-free-check.mjs` (headless Chromium: AI Buddy chat and read-aloud, the Home daily brief, two rendered photos of notes uploaded at once into the quiz generator with their combined text turned into a quiz and answered, a photo uploaded into the flashcard generator to make a deck, the Photos tab in the add-to-deck generator, photo OCR of a rendered test image in Homework help, and the Settings AI card). Both scripts make real requests to the free gateways. After the new features were added, `scripts/qa/smoke-free.mjs` was rerun against a rebuilt live server on 2026-12-20 and passed 12/12 API checks. The final UI run passed 24/24 browser checks: chat, AI Buddy, daily brief, and quiz ran through the Kilo backup after Free.ai's anonymous daily allowance ran out, and the two photos were read one after the other and their text was joined in the quiz box while Kilo's vision route returned 503.

---

## Using Blue Book

- **Home:** a daily **Start here** prompt (everyday ideas like "Clean your room for 10 minutes" or "Study for your test for 25 minutes", with a due review or near deadline shown beside it under "Also on your plate" when you have one), a **Next class** widget with time, place, and a **Leave by** time from your walk minutes (saved on this device), a **Weakest topic this week** card built from quiz misses and card ratings, daily brief, today's plan, due reviews, deadlines, streak, and quick actions.
- **Notes:** rich-text editor (headings, tasks, tables, code, `$math$`), autosave, templates, `[[wikilinks]]` backlinks, "Ask your notes" semantic search, comments, share/collab room, **version history with restore below History**, print/PDF, and one-click **Flashcards**, **Quiz**, and **Explain** actions.
- **Flashcards & Study:** make decks from pasted text, a note, a lecture, or one or more photos **or scanned PDFs**; CSV and Anki `.apkg` import, CSV export, spaced-repetition study with four ratings and keyboard shortcuts, cram mode, and stats. **Save offline** stores a deck in IndexedDB so it can be studied without a network; ratings sync when you reconnect. The Flashcards page lists saved packs and lets you sync early. **Arcade** turns any deck, or a built-in 12-card starter pack, into ten short learning games: Quiz Rush, Type Blitz, Match Mania, True or False, Boss Battle, Tower Stack, Tic-Tac-Toe Trivia, Term Bingo, Word Scramble, and Letter Saver. A completed round earns up to 30 XP once per game, deck, and UTC day; replays still update best scores, and games never change due dates.
- **Quizzes:** generated from notes, lectures, decks, pasted text, or one or more photos **or scanned PDFs**; multiple choice, short answer, and essay with feedback and explanations; weak topics go to the review queue. An incomplete grading reply (no score or feedback, or no usable rubric row for an essay) is retried once; with Free AI the backup gateway is tried in the same attempt, and if the grade is still incomplete the quiz shows a clear message and the student can check the answer again. **Timed exam** builds a countdown quiz from weak topics and missed questions in your existing quizzes (3–20 questions, 5–180 minutes), with a score report and short study plan at the end. **Save offline** stores a quiz in IndexedDB: multiple choice grades on the device, written answers are saved and AI-graded when the attempt syncs.
- **Lectures:** record in-browser, upload audio/video, or run the demo lecture. Browser recordings (WebM/Opus or MP4/AAC) and other non-MP3/WAV uploads are converted to mono WAV in the browser before upload so the keyless free provider can transcribe them (about 15 minutes fits under its 15 MB inline limit; MP3/WAV under the limit pass through). The pipeline produces a timestamped transcript, study guide, flashcard deck, practice quiz, and calendar review reminder. Click transcript lines to take timestamped notes.
- **Calendar & Grades:** events, syllabus import, **school calendar `.ics` import from Canvas, Blackboard, Google Classroom, or another feed (URL or file)**, study-block breakdown and automatic study blocks for imported deadlines/exams, iCal export and read-only subscription feed; weighted course grades, drop-lowest, "what do I need on the final", **"what do I need on the next quiz"**, GPA and what-if GPA, a **semester forecast** (projects ungraded work from current averages, labeled as an estimate), and a **plain-words GPA explainer**.
- **College life & money:** **Habits & routines** (default routines like clean room, make bed, water, study, movement, and sleep; a weekly check-in grid, streaks, custom habits), **To-dos & chores** (quick picks such as clean your room, due dates, priority, course, filters), **Weekly reset** (a college life-admin checklist for laundry, meals, budget, next-week calendar, bag, meds, messages, fun, and sleep that rolls over each week), **Exam planner** (topics, confidence, and a day-by-day study plan weighted toward weak topics), **Course readings** (page progress, due dates, notes, and a **Tonight's reading time** estimate from your reading speed and pages left), **Attendance** (classes from your courses, attended and missed counts, syllabus absence limit, attendance rate), **Budget** (monthly income, savings goal, category limits, expenses, and safe-to-spend per week), **Scholarships** (statuses, deadlines, amount totals, requirement checklists, and links to official pages), and **Sleep log** (bedtime, wake time, computed hours, quality, 7-night average and chart, and a nightly goal). Each tool saves through the encrypted account state route and works offline with queued saves.
- **Daily life (`/daily`):** leave-by time for classes from your prep and walk minutes, a morning launch checklist (shower, meds, bag, keys, charger), a laundry timer that survives reload, a leftovers list that says "Eat this first", a dinner picker, a weekly roommate chore rota, a sick-day email draft and catch-up list, medication and refill reminders, a monthly adulting checkup, a call-family reminder, a weekend packing list, move-in/move-out checklists by dorm item, and a first-week checklist for a new semester.
- **Wellness (`/wellness`):** mood check-ins with a 7-day trend, a stress SOS card with 5-4-3-2-1 grounding, a box-breathing timer, 988/911 quick actions, saved counseling info, no-equipment room workouts, a wind-down routine with screen curfew, a sick-note helper, a food pantry and free meal locator, clinic and insurance cards, break nudges for eyes, posture, and water, homesickness tips, a weekly "join one thing" nudge, and a night-out safety check.
- **Study hub (`/study-hub`):** a timed practice exam from notes or photos, a mistake journal with retest dates, "teach it back" voice mode, hidden-label diagram cards, a formula sheet builder, PPTX slide import to flashcards (with a **Create Flashcards deck** button that turns saved slide cards into a real spaced-repetition deck), a participation log, office-hours prep, a study group board by course, and textbook chapter quizzes with page numbers.
- **Study kit (`/study-kit`):** a catch-up plan after a missed class, an essay outline library, a source quote bank with MLA/APA citation lines, a "too close to the source?" paraphrase check, whiteboard and handwriting scans saved as notes (photos or PDFs), a key-term glossary across courses, and a mixed-course practice quiz for finals.
- **Campus board (`/campus-board`):** a club finder by interest and meeting day, a free-food board, a study room finder, an event going list, a roommate conflict script, a walk-home check-in timer, a campus job board, intramural signup list, meetup board by major and year, commute buddy board, signup deadline list, birthday reminders, dining hall hours and menus, a campus resource guide, a weekly "one new thing" card, and free-time overlap with a friend. These are personal boards; sharing uses copy buttons, not a live student directory.
- **Money tools (`/money-tools`):** a receipt photo to parsed expense (with an optional add-to-Budget step), rent and bill splitting, textbook price comparison and a for-sale list, a subscription tracker, trip budget planner, a "can I afford this?" check against Budget's safe-to-spend, FAFSA and aid renewal reminders, a scholarship essay reuse library, an emergency fund goal, a first credit card checklist, grocery price-per-unit lists, a resale tracker, a small-habits cost card, and a campus-job tax form guide.
- **Career toolkit (`/career-plus`):** an application tracker, resume keyword match to a job post with optional AI feedback, a voice mock interview with local feedback, career fair prep with an intro pitch, offer comparison, grad program checklists, a recommendation-letter request helper, alumni outreach drafts, a class-project portfolio with copy and print, a skill gap plan, a part-time work vs class schedule conflict check, and an internship weekly log.
- **Toolbox (`/toolbox`, `/capture`):** a quick-capture inbox for links and text (also the PWA share target, prefilled from shared title, text, and URL), voice capture for tasks and notes, a weekly recap, a semester timeline that merges milestones with calendar events, streak sharing text with a buddy, a smart digest time and preview, a syllabus date parser that rolls dateless past dates to the next upcoming year and can add exams and deadlines to the calendar, and a backup reminder with a one-tap full export download. The command palette (Ctrl+K or ⌘K) is in the header.
- **Life & campus:** weekly meal plans with grocery list and pantry tracking (saved plans replace or remove meals whose recipe left the catalog, using a recipe that fits the saved plan rules), **150 built-in recipes** (14 enriched classics plus 136 diverse generated recipes across 21 formats, 8–10 steps each; no two generated recipes share more than one main component and same-format dishes spread their sauces) with search, meal filter, sort, "Surprise me", and show-more paging; **204 life-skills guides** (4 core plus 200 step-by-step adulting guides across 10 categories, 6 detailed steps each) with search, category chips, and show-more paging; focus timer (with water and stretch nudges during focus blocks and an optional pages, problems, or cards count goal), cheat sheets, emails, groups, campus events, language roleplay, career practice, reading, and writing feedback.
- **AI Buddy / Advisor / Emails:** chat with context from your notes and enabled memories. Integrity mode is on by default; the AI gives hints before answers and refuses to write graded work. Answers lead with the point in shorter text, the waiting row shows elapsed seconds and a Stop button, a failed question has Try again, desktop focuses the message box on load, `/` jumps to it, and the last reply offers quick-reply chips. Daily briefs are cached for 10 minutes.
- **Settings:** profile and trusted contact (the school field is a searchable picker of 5,914 U.S. colleges, universities, community colleges, and trade schools from the federal IPEDS directory, searchable by name, nickname, abbreviation, city, or state; a custom name can still be typed, and schools that share a name are saved with their city and state), appearance (theme, accent, dyslexia-friendly font, text size, color-blind-safe palette, reduced motion), **Play & fun** (player name and avatar, stage, pace, timer, question direction, sound, confetti), AI integrity/context/memory plus the **Daily AI use meter** (requests used, remaining, reset time, by-task counts), notifications (quiet hours, module switches, **browser push reminders that arrive when Blue Book is closed**, in-app and push test buttons), privacy (**email verification/resend**, export, delete/restore, feed token), and an always-available "Get help now" card.
- **Account recovery:** Register with an email, verify it from the email link or Settings → Privacy & data, and use **Forgot password?** on the sign-in page to get a one-hour reset link. With no mail key set, development servers show the link in the page; with `RESEND_API_KEY` set, Blue Book sends the email.

### Accessibility and appearance

Use **Settings → Appearance** to switch light/dark/system, pick an accent, enable the Lexend dyslexia-friendly font, change text size, and turn on the color-blind-safe palette. The app supports full keyboard navigation, has a skip link, labels every control, and shows status with text or icons as well as color.

### Install as an app

After loading the built app over HTTPS (or localhost), use the browser's **Install app / Add to Home Screen** option. The manifest and icons are served from `apps/web/dist`; the service worker precaches the shell for offline reading, queues edits made offline, and receives Web Push reminders. The manifest also registers a **share target** at `/capture` so a phone share sheet can send a link or text to your quick-capture inbox, and the header has a camera button for the same form. Open tabs check for a new deploy every minute and when the tab becomes visible, focused, or back online, then reload once when the new worker takes control, so new builds load without clearing the site cache. On iPhone and iPad, add Blue Book to the Home Screen before turning on push reminders (iOS 16.4+).

---

## Deployment checklist

**Option A — Freebuff Sites (Cloudflare Worker, hosted by Freebuff).** The repository is ready for the Freebuff **Publish** button and `freebuff-site.json` deploys. `npm run build` builds the PWA, then bundles `apps/server/src/worker.ts` into one ESM Worker module (`apps/web/dist-worker/worker/index.js`, about 2.1 MiB gzip). The Worker runs the same Express app through `cloudflare:node`, uses `sql.js` (asm.js build) for SQLite, saves the database as an R2 snapshot, and uses D1 for a request lock. `freebuff-site.json` is the deploy manifest. `wrangler.jsonc` declares the `DB` (D1) and `FILES` (R2) bindings for local testing and the Publish button.

1. Add storage for the environment (Sites panel, or `sites_setup add_storage`): a D1 database bound as `DB` and an R2 bucket bound as `FILES`. Preview and production each need their own pair.
2. Add the Worker secret `DATA_ENCRYPTION_KEY` for that environment (32 bytes as 64 hex characters, for example `openssl rand -hex 32`). `PUBLIC_URL` is optional: the Worker uses the request origin when it is unset. Optional secrets: `RESEND_API_KEY` and `EMAIL_FROM` for real email, and `GEMINI_API_KEY`, `NVIDIA_API_KEY`, or `OPENAI_API_KEY` for a keyed AI provider.
3. Deploy `freebuff-site.json` to **preview** first (the Publish button does this flow), then check `/api/health` and open the app on the preview URL. Production needs your OK.
4. Back up the R2 object `bluebook/db.sqlite` (the full SQLite snapshot) and keep `DATA_ENCRYPTION_KEY` in a safe place. Losing the key makes encrypted columns unreadable.
5. Local check: after `npm run build`, run `npx wrangler dev --config wrangler.jsonc --port 8787 --var DATA_ENCRYPTION_KEY:<hex> --var PUBLIC_URL:http://127.0.0.1:8787`. Local D1 and R2 state lives in `.wrangler/state`.

On Sites the Worker uses AES-256-GCM and PBKDF2-SHA256 with 100,000 rounds (through `node:crypto`; hosted Cloudflare Workers rejects higher counts, while local `wrangler dev` does not) instead of libsodium, so a database file cannot be moved between the Node server and the Sites Worker. The collab room uses HTTP polling and `PUT /api/shared/:token` on both runtimes. Local Tesseract OCR is not available in the hosted Worker. The Worker has no background push scheduler, so reminders that arrive while the app is closed need the Node server; push on Sites also needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` secrets (without them Settings reports push as not configured). See [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) §5 for the snapshot and concurrency limits.

**Option B — Render Blueprint (managed Node host).** Blue Book also runs as a long-running Node server with a persistent disk. The repository includes [`render.yaml`](render.yaml):

1. Push the repository to GitHub or GitLab. This project has no remote yet, so for example:

   ```bash
   git remote add origin https://github.com/<you>/blue-book.git
   git push -u origin HEAD:main   # Render deploys the repository's default branch
   ```

2. In the Render Dashboard, choose **New → Blueprint**, select the repository, and apply [`render.yaml`](render.yaml). It defines one Node web service on Node 24.22.1, the build and start commands (with the devDependencies the build needs), health check `/api/health`, a 1 GB disk at `/var/data`, and env vars `NODE_ENV=production`, `DATA_DIR=/var/data`, and a generated `DATA_ENCRYPTION_KEY`. It uses the **standard** plan (2 GB RAM, $25/month, plus $0.25/GB/month for the disk) because the Vite production build needs about 1 GB of RAM.
3. Blueprint setup asks for three optional secrets: `GEMINI_API_KEY`, `NVIDIA_API_KEY`, and `RESEND_API_KEY`. Leave all three empty to start: the server uses the keyless Free AI provider, and account emails are saved in the server outbox instead of sent. You can add them later under the service's **Environment** tab. An AI key selects its provider automatically; leave `AI_PROVIDER` unset. Add `FREE_AI_URL=""` under **Environment** to run offline on mock instead. All users of one server share its IP-based free AI allowances (see the limits and privacy notes above). Read the free-tier privacy notes before sending student data.
4. After the first deploy, open the service URL and check `/api/health`. Copy `DATA_ENCRYPTION_KEY` from the Render Dashboard into a secret manager. Render takes daily disk snapshots, but the key is not in the disk: back it up separately, or encrypted notes and account data cannot be recovered. Test a snapshot restore before you depend on it.
5. To send real verification and password-reset emails, set `RESEND_API_KEY` and `EMAIL_FROM` under **Environment**. `EMAIL_FROM` must use a domain verified in Resend. Without these, emails are only saved in the outbox. To use a custom domain, set `PUBLIC_URL=https://your.domain`.

**Option C — Your own server or container host.**

1. Build: `npm run build`.
2. Set production env vars: `NODE_ENV=production`, `DATA_ENCRYPTION_KEY` (strong, stored in a secret manager), `PUBLIC_URL=https://your.domain`. For AI, leave all provider keys unset to use keyless Free AI (add `FREE_AI_URL=""` to turn it off and run offline on mock), or set `GEMINI_API_KEY` (selected automatically), `NVIDIA_API_KEY` (selected automatically, or force it with `AI_PROVIDER=nvidia`), `OPENAI_API_KEY`, or `AI_PROVIDER=mock`.
3. Run `npm start` behind a TLS-terminating reverse proxy (Caddy, Nginx, or a platform load balancer). The collab room uses HTTP polling, so no WebSocket upgrade forwarding is needed.
4. Persist `data/` (SQLite database, uploads, feed data). Back up the database and uploads on a schedule, and back up the encryption key separately.
5. Optionally seed a demo account only in staging, never in production.
6. Before opening to real students, complete the launch checklist in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) — especially the safety-copy review by a qualified mental health professional and moderation plans for community features.

---

## Troubleshooting

- **"DATA_ENCRYPTION_KEY is required in production"** — set the key, or run without `NODE_ENV=production` for local preview.
- **Blank or unstyled page after build** — make sure Tailwind uses the repo-root config (`apps/web/postcss.config.js` points at `apps/web/tailwind.config.ts`, and the config uses `content.relative = true`). The included scripts are already set up this way.
- **`npm install` warnings about native modules** — use Node 24.22.1 (the version in `render.yaml`). If better-sqlite3 needs a rebuild, run `npm rebuild`.
- **Port already in use** — set `PORT=3001 npm start` and update `PUBLIC_URL` / the Vite proxy target as needed.
- **Playwright missing browser** — run `npx playwright install chromium`.
- **Demo data looks changed** — run `npm run seed` to reset the demo database.
- **AI features return a configuration error** — check the key for the forced provider (`GEMINI_API_KEY`, `NVIDIA_API_KEY`, or `OPENAI_API_KEY`), remove any unknown `AI_PROVIDER`, or set `AI_PROVIDER=mock` for the deterministic offline provider. `GET /api/health` shows the selected provider and model. With Free AI, a rate-limit error means the shared free allowance for the server's IP address is used up: wait, try again tomorrow, or add a key. `FREE_AI_URL=""` turns Free AI off.
