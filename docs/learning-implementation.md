# Learning implementation checklist

The 8 December 2026 specification is a requirements source, not an instruction to change the existing examination contract. This checklist records the repository-specific plan and observed baseline.

Detailed implemented routes, test mapping, deployment steps and remaining release blockers are in [learning-handoff.md](learning-handoff.md).

The newer intelligent book processing specification and its current phase status are tracked in [intelligent-book-pipeline.md](intelligent-book-pipeline.md).

## Professional portal roadmap

- [x] **Portal phase 1 — navigable workspaces:** dedicated student dashboard, library, book, topic, practice, plan, revision, flashcard, note and progress URLs; dedicated faculty overview, academic structure, book library, book editor, enrollment, assessment, review and reporting URLs. Authenticated links survive refresh and browser history. The dashboard uses existing learner APIs and enrolled books. Existing examination paths remain in the exam workspace.
- [ ] **Portal phase 2 — student experience:** refine the course and week views, assignment states, progress summaries, mobile layouts and accessibility of all authenticated learning screens.
- [ ] **Portal phase 3 — faculty workflows:** improve book authoring, weekly planning, enrollment, review queues and reporting into focused task screens with clearer validation and feedback.
- [ ] **Portal phase 4 — organization experience:** complete account provisioning, institutional scope, role based navigation, support and operational reporting across the RLKG group.
- [ ] **Portal phase 5 — release readiness:** finish the authenticated keyboard/mobile audit, mixed learner/exam load test, restore rehearsal and staging verification described below. Production deployment still requires user permission.

## Baseline and integration map

- [x] React/Vite single-page app in `src/App.jsx`; admin shell, navy theme, quiz and student-join components live under `src/components`.
- [x] Express routes in `server/app.js`, with public `/api/quizzes/:id?mode=student`, `/join/:id`, verification, claim, submission and result routes. These stay untouched.
- [x] Existing admin bearer auth in `server/auth.js`; students have durable directory IDs but no learning login. Add provisioned learner credentials without changing exam joining.
- [x] Indexed SQLite database `server/data/quizora.db` with transactional import from the original `quizora.json`; separate legacy and learning tables preserve the existing service contract and records.
- [x] Existing `extractDocument` handles PDF/DOCX/text. Gemini adapter lives in `server/pipeline/gemini.js`. Learning must validate evidence and approval separately from exam generation.
- [x] Docker serves Vite build and API together; `server/data` and `server/uploads` are mounted. Learning uses the same persistence volume.
- [x] Baseline: `node --test` finds zero tests. `node node_modules/vite/bin/vite.js build` fails because the local dependency install lacks `jspdf`. `pnpm build` initially attempts to replace `node_modules` without a TTY.

## Current implementation pass (10 December 2026)

Baseline on `new-feature`: `node --test` passed 6 tests; `node node_modules/vite/bin/vite.js build` passed with existing bundle-size and dynamic-import warnings. No lint or typecheck script exists. The document's public learning authentication sentence conflicts with the user's later request for an open `/learning` library; only reviewed published lessons are public. Personalized study, source files, answers, analytics and staff functions remain authenticated.

The current implementation is functional but the original phase checkmarks below describe the **core**, not every acceptance criterion. Work through these remaining items in order and run the test suite and build at each gate:

- [x] **Phase 1, P0 curriculum completion:** revision-checked edits and guarded archive/restore for programs, cohorts, subjects and books; staff UI; scope, dependency and legacy regression tests. `node --test` passed 6 tests and Vite build passed after this phase.
- [x] **Phase 2, P0 content completion:** draft source removal; nested structural split/merge and strict ordering; reviewed PDF/TXT/DOCX outline suggestions; scanned PDF OCR with confidence gating; leased extraction/generation recovery; source-range and per-claim AI evidence checks. Generated lesson blocks can carry objectives, summaries, explanations, key concepts, examples and glossary entries when supported by the source. Draft lessons can split at paragraph boundaries into independently reviewed parts. OCR needs an English Tesseract language pack available locally or through the default CDN. Semantic support of a quoted claim still requires teacher review.
- [x] **Phase 3, P0 assessment completion:** revision-checked blueprint editing and pause/activate; difficulty and approved-pool validation; per-attempt feedback release policy; optional strict prerequisite gating; written grading audit/revision safeguards; concurrent attempt tests. `npm test` passed 9 tests and `npm run build` passed after this phase.
- [x] **Phase 4, P0 adaptive completion:** teacher approved node mapping carries reading and matching-question mastery across published versions; study tasks receive dates based on learner timezone, capacity and target date; the server refreshes persisted plans hourly as evidence expires; the reader has previous/next topic controls; learner and staff views report book/week coverage. `npm test` passed 11 tests and `npm run build` passed after this phase.
- [x] **Phase 5, P1 completion:** revision due dates tested at local midnight; tutor redaction, unsupported evidence and durable burst/daily quotas tested; notes and bookmarks enforce ownership and enrollment across archived versions; scoped teacher daily trends and cohort comparison are available. `npm test` passed 12 tests and `npm run build` passed after this phase.
- [ ] **Phase 6, release hardening:** repeatable SQLite/file backup verification and isolated restore drill, request IDs and safe malformed-body errors, public load baseline, and a public learning error/retry screen are implemented. The learner's written answer is now flushed before practice submission; keyboard skip links were added to staff and student workspaces. Public library, topic reader and student sign-in were checked at a 390 px viewport. `node scripts/local-release-smoke.mjs` rehearses production-mode routes and feature-flag rollback against disposable SQLite data. Full authenticated keyboard/mobile audit, mixed learner/exam load and real container staging rehearsal remain open. Production deployment requires separate user authorization.

## Earlier phase gates

- [x] 1. Foundation (P0 core): additive learning collections, student sign-in/provisioning, scoped academic entities, enrollment, admin navigation, permission and legacy route regression tests.
- [x] 2. Content (P0 core): source upload/extraction, reviewed versioned tree/resources, publish validation, protected source and reader, content tests.
- [x] 3. Assessment (P0 core): approved practice bank and blueprints, diagnostic, resume/autosave/submit, server scoring, attempt snapshot, manual grading and security tests.
- [x] 4. Adaptive (P0 core): deterministic mastery, progress, persistent study plan and staff analytics, weak-topic and coverage tests.
- [x] 5. Reinforcement (P1 core): revision schedule, flashcards, notes, bookmarks and source-grounded tutor, privacy and scheduling tests.
- [ ] 6. Hardening: full regression, mobile/accessibility review, build, deployment and backup documentation. Do not deploy without permission.

## Compatibility rules

Learning endpoints use `/api/learning`; the admin UI is a sibling workspace item. `/learning` is the public, read-only library for approved published lessons, while `/study` retains authenticated personal learning. Learner authentication is separate from exam join codes. Learning practice attempts and answer keys never enter legacy `quizzes` or `attempts`. Feature flag `LEARNING_ENABLED` defaults on in development and may be disabled in production for staged rollout.
