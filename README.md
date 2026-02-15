# FinIdeas Offline-First Conference Follow-up System

Pilot-ready, hackathon-grade MVP to capture conference leads offline, preserve context (text + audio), auto de-duplicate, and drive structured follow-ups with reliable sync.

## Stack
- React + Vite + TypeScript PWA
- PouchDB (offline browser DB)
- CouchDB (sync target via Docker)
- Fuse.js (fuzzy duplicate detection)
- Vitest (unit tests)

## Toolchain Baseline
- Vite `7.x`
- Vitest `4.x`
- vite-plugin-pwa `1.2.x`
- Recommended Node.js: `20.19+` (or `22.12+`)

## Repo Structure
- `apps/pwa` — web app with 4 MVP pages
- `apps/admin` — read-only admin dashboard for sales managers
- `packages/shared` — domain types + scoring/normalization rules
- `packages/core` — PouchDB repositories, dedupe, merge, sync
- `infra` — CouchDB local setup

## Quick Start
1. Install dependencies:
   - `npm install`
2. Start CouchDB:
   - `cp infra/.env.example infra/.env`
   - `npm run couchdb`
   - `npm run couchdb:apply-validation`
3. Run app:
   - `npm run dev`
4. Open `http://localhost:5173`

## Admin Dashboard (Sales Managers)
- Runs as a separate read-only app on port `5176`.
- Uses the same CouchDB credentials/env vars (`VITE_COUCHDB_URL`, `VITE_COUCHDB_USER`, `VITE_COUCHDB_PASSWORD`).

Run:
- `npm run admin:dev`

Build:
- `npm run admin:build`

## CouchDB Server-side Schema Guard
- Validation is enforced with CouchDB `validate_doc_update` in `_design/schema_validation`.
- Run `npm run couchdb:apply-validation` whenever the database is recreated.
- This blocks invalid direct writes (for example via `curl`) in addition to app-side validation.
- Lead email and phone are format-checked server-side (`email` regex, `phone` 7-15 digits).
- Cleanup smoke-test docs with: `npm run couchdb:cleanup-test-docs`.

## Optional: Audio→Text + Business Card OCR (Local Processor)

This repo includes a local processor (`apps/processor`) that watches CouchDB for new audio/image notes and fills in:
- `transcriptText` for audio notes (Speech-to-Text)
- `ocrText` + `ocrExtracted` for image notes (Business card OCR)

### Install prerequisites (macOS)

OCR (required for OCR):
- `brew install tesseract`

Speech-to-text (required for transcription):
- `brew install ffmpeg`
- Install Whisper CLI (pick one):
  - `pipx install openai-whisper`
  - or `python3 -m pip install -U openai-whisper`

### Run processor
- In a separate terminal: `npm run processor`

### Demo flow
1. Record an audio note and/or add a business card photo in **Lead Detail** (works offline).
2. Go online and click **Sync Now** in **Leads** to push notes + attachments to CouchDB.
3. The processor writes transcript/OCR back into the same note doc.
4. Click **Sync Now** again to pull results into the PWA and view them inline.

## 2-Minute Demo Script
1. Open app and create a lead in **New Lead**.
2. Open DevTools and set network to Offline.
3. Add text note + record audio note on **Lead Detail**.
4. Create follow-up task in **Follow-ups**.
5. Return network Online and click **Sync Now** in **Leads**.
6. Show sync timestamp and dedupe badge (create similar lead with same phone/email to trigger).

## Notes
- Browser replication requires CouchDB CORS enabled (configured in `infra/docker-compose.yml`).
- No external paid services are used.
