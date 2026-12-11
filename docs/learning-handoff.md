# Learning Management engineering handoff

The 8 December 2026 specification supplied product requirements. The current repository and the user's compatibility rules control implementation.

## Discovery checks

### Architecture and frontend

This is one React/Vite app in `src/App.jsx`. The navy RLKG admin shell, quiz pages and public `/join/:id` exam entry are retained. Public learning has separate browser pages at `/learning` (home), `/learning/library` (searchable published books), `/learning/books/:bookId` (week-by-week contents), `/learning/books/:bookId/topics/:nodeId` (approved lesson reader), and `/learning/about`. These pages need no sign-in and use the existing public learning API. Staff Learning Management remains in the existing authenticated workspace navigation. The separate personalized learner portal remains at `/study`.

### Backend and authentication

`server/app.js` serves Express routes. Existing main and department admin bearer sessions remain authoritative for staff. Learning provisions separate password-hashed credentials for directory students and signs learner-only bearer tokens. Department staff need an explicit subject assignment, in addition to existing department scope. Learning routes are isolated under `/api/learning`.

### Database and deployment

`server/store.js` now uses indexed SQLite tables in `server/data/quizora.db`. The first database access imports any existing `server/data/quizora.json` transactionally and leaves the JSON untouched as a backup. Separate legacy and learning tables hold exams, curriculum, content versions, accounts, enrollments, attempts, plans and personal data. Learning source files live under `server/data/learning-sources`, outside the legacy static `/uploads`. Docker already persists `server/data`. Corrupt JSON or SQLite fails closed instead of silently resetting data.

### Gemini and examination workflows

The existing PDF/DOCX/TXT extraction and Gemini adapter are reused. Learning adds source-limited lesson/question/card generation and a source-grounded tutor. Generated output stays draft until reviewed. Existing exam create, launch, key-free public read, attempt-list and end routes are covered by the regression test. Email verification, student claim, submission and result email were inspected but have not been exercised end to end by this suite.

### Baseline

Before changes, `node --test` found zero tests. The build failed because the checked-out dependencies lacked `jspdf`. A locked `pnpm install --frozen-lockfile --ignore-scripts` completed and the build now passes. There are no lint or typecheck scripts in this repository.

## Phase status

- **Foundation (P0 core):** additive store, feature flag, learner sign-in, scoped program/cohort/subject creation, reviewer assignment, individual/cohort enrollment and admin navigation implemented.
- **Content (P0 core):** authorized upload, background extraction, draft lessons and questions, Gemini generation, review, versioned publish, protected file streaming and reader implemented.
- **Assessment (P0 core):** approved MCQ/written items, blueprints, diagnostic/practice/review, resume, revisioned autosave, server scoring, manual written review and expiry autosubmit implemented.
- **Adaptive (P0 core):** recent distinct-question mastery, provisional evidence, parent coverage, reading activity, persisted study tasks/preferences and scoped staff analytics implemented.
- **Reinforcement (P1 core):** review intervals, approved flashcards, private notes/bookmarks and source-grounded tutor implemented.
- **Hardening:** local backup/restore drill, checksums and table-count verification, request IDs and safe malformed-body errors, public read load baseline and a public learning retry screen are implemented. Written practice answers flush before submission, and staff/student workspaces have keyboard skip links. A disposable-data production-mode route smoke verifies the learning flag and exam join route. Mixed learner/exam load and full authenticated accessibility/staging review remain release gates.

## Remaining requirements

- Scanned PDF OCR fallback, reviewed numbered-heading suggestions, and leased recovery for extraction/generation jobs are implemented. Generated lesson blocks carry a kind and individually validated exact source quotes, shown to the reviewer; semantic support still depends on teacher approval. Supported blocks include objectives, summaries, explanations, key concepts, examples and glossary entries. Unreadable or low-confidence OCR pages are flagged and publication blocked.
- Blueprint editing is revision checked, with rule changes blocked after the first attempt and pause/activate still available. Draft structure supports sibling merge and child-topic split with revision checks; draft lessons can split at paragraph boundaries into independently reviewed parts. Academic metadata supports revision-checked edits and guarded archive/restore; unused draft sources can be removed. Draft lessons and questions can be edited before approval, and staff can see version history. New versions are copied as drafts for fresh review.
- Diagnostics distribute questions across root topics when the approved pool allows it. Optional MCQ difficulty counts validate against the approved pool; strict prerequisite gating is configurable. Feedback release is snapshotted per attempt, with separate submit/grade/never policies. Staff written review enforces rubric bounds, a comment, an optimistic revision, and grader/time audit fields. Automated rubric-based subjective grading remains open; manual written review is the supported grading path.
- Teachers can approve explicit old/new topic mappings before publishing a new version. Read completion carries only for mapped topics; recent mastery evidence carries only when the same logical question is approved in the new topic. Study tasks are dated using the learner timezone, daily capacity and optional target date, and a server timer refreshes saved plans hourly as evidence ages out. Reader previous/next controls and book/week coverage are available. Learners can navigate active bookmarks and export private notes.
- Scoped cohort comparison and daily trend tables are available beside learner analytics and CSV export. Comprehensive mobile/keyboard audit, production load test and backup/restore drill remain. No performance target has been measured.

## Route and access map

Public read-only endpoints are `/api/learning/public/books`, `/public/books/:id/structure`, and `/public/nodes/:id/content`. They return only active published books and approved visible lessons, without source files, answer keys or personal data. Staff endpoints include `/api/learning/programs`, `/cohorts`, `/subjects`, `/reviewers`, `/assignments`, `/students/:id/account`, `/books`, `/books/:id/versions`, `/books/:id/sources`, `/sources/:id`, `/books/:id/sources/:sourceId/outline` (preview/apply), `/books/:id/nodes`, `/nodes/:id` and draft `/nodes/:id/split` or `/merge`, `/nodes/:id/resources`, `/resources/:id` and `/resources/:id/review`, `/books/:id/generate`, `/jobs/:id` and `/jobs/:id/retry`, `/books/:id/publish`, `/books/:id/unpublish`, `/books/:id/questions`, `/questions/:id` and `/questions/:id/review`, `/blueprints`, `/practice/pending`, `/enrollments`, `/enrollments/cohort`, `/analytics`, `/analytics/trends`, `/analytics/comparison` and `/analytics/export`, and flashcard review. Learner endpoints include login, books, structure, reader/content, protected source file, blueprint list, practice lifecycle, progress, mastery, study plan/preferences/tasks, revision, flashcards, notes and `/notes/export`, bookmarks and tutor. Legacy `/api/quizzes` routes and `/join/:id` are unchanged.

## Configuration and recovery

For scanned PDFs, provide an English Tesseract language pack (`eng.traineddata.gz`) in a local directory and set `LEARNING_OCR_LANG_PATH` to that directory. Without this setting, Tesseract fetches the pack from its default CDN on first use and caches it under `server/data/ocr-cache`. Offline deployments should preload the file and mount the directory. To run the scanned PDF integration test locally, set `LEARNING_OCR_LANG_PATH` before `node --test test/learning-outline.test.js`. OCR runs only in the learning extraction worker and does not change exam PDF processing.

Use `npm test`, `npm run build`, and `npm run db:check`. Configure existing `SECRET_KEY` and optional server-side `GEMINI_API_KEY`/`GEMINI_MODEL`. `LEARNING_ENABLED=true` enables the API. Production Docker defaults this flag to `false` for staging. `DATABASE_PATH` defaults to `server/data/quizora.db`. The backup CLI reads the same database and `STORAGE_PATH` as the service. For a production-consistent backup, stop writes first, then run `node server/backup-learning.js create <new-private-backup-directory>` and `node server/backup-learning.js drill <backup-directory>`. The CLI uses SQLite's online backup for the database, copies learning sources and legacy uploads, records SHA-256 hashes and table counts, and verifies an isolated restore; the drill never replaces the live database. Keep the private backup directory outside the repository and restrict access because it contains learner and exam data. The old `quizora.json` is a pre-migration snapshot only; edits after migration are in SQLite. Setting `LEARNING_ENABLED=false` disables learning access without deleting records. No production deployment or credential rotation was performed.

## Requirement-to-test mapping

| Requirement | Automated evidence | Outstanding check |
| --- | --- | --- |
| Legacy exam compatibility | `test/learning.test.js`: create, launch, public key-free read, lookup, verification, claim, submit, result, attempt list, end; legacy arrays unaffected by learning | SMTP delivery of verification and result emails |
| Permissions | Unenrolled learner, protected source, private notes/cards, revoked reviewer | Broader multi-institution policy if introduced |
| Content and versioning | Extraction, OCR, outline review, draft edit/review, publish, new version/history, hidden node, historical result | Teacher review remains necessary for semantic evidence quality |
| Gemini jobs | Stubbed provider, invalid evidence filtered, review-only draft | 429/timeout and restart/retry |
| Practice | Revision conflict, duplicate/concurrent start, expiry, scoring, blueprint edit and pool checks, feedback release variants, prerequisite gate, written review audit; written drafts are sequentially saved before submission | Automated subjective rubric grading and browser race replay with a live learner account |
| Mastery and plan | 1/1 insufficient, 4/5 proficient, repeat/weighted/expired evidence, explicit version carry map, timezone midnight boundary, dated tasks, scheduled expiry refresh, book/week coverage | Wider timezone and long-horizon planning matrix |
| P1 privacy | Key-free cards before reveal, private notes and export, tutor cohort denial/redaction/unsupported-answer fallback/quotas, archived and unenrolled note/bookmark ownership | Broader adversarial tests |
| T-10 operations | `test/learning-backup.test.js` checks SQLite/file snapshot, restore, overwrite refusal and tamper detection; malformed JSON returns a request ID and safe 400; local public read load measured; keyboard skip links and 390 px public/entry layout checked in browser; production-mode disposable-data smoke checks flag on/off, public learning and exam join | Mixed learner/exam writes on staging, authenticated mobile/keyboard audit, SMTP delivery and production security review |

Local Phase 6 checks (10 December 2026): `npm test` with `LEARNING_OCR_LANG_PATH` passed 14 tests, including SQLite/file backup and restore; `npm run build` passed with existing bundle-size and ineffective dynamic import warnings. `npm run db:check` reported SQLite integrity `ok`, schema version 1 and 47 indexes. `node server/backup-learning.js create tmp/phase6-backup` and `drill` both passed locally. `node scripts/load-read.mjs` measured the public books endpoint at 20 concurrent requests over 200 reads: p95 124 ms, 200/200 HTTP 200. At 100 concurrent requests over 1,000 reads: p95 405 ms, 1,000/1,000 HTTP 200. These are local read-only measurements on a development server, not staging capacity or exam submission evidence. Mixed load, staging restore, authenticated mobile/keyboard review, SMTP delivery and production security review remain open.

Follow-up local checks (10 December 2026): `npm test` passed 15 tests after the written-answer save ordering change; `npm run build` passed. At 390 px the public library and topic reader had no horizontal overflow, the student sign-in fit, and Tab focused the public skip link first. `node scripts/local-release-smoke.mjs` passed with disposable data in `NODE_ENV=production`: health and exam join returned 200 with learning both enabled and disabled; the public learning API returned 200 enabled and 404 disabled. Docker was unavailable locally, so this is not a container or staging rehearsal. A learner account was not provisioned in the live local database for an authenticated browser audit.
