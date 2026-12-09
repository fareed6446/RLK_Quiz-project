# Learning implementation checklist

The 8 December 2026 specification is a requirements source, not an instruction to change the existing examination contract. This checklist records the repository-specific plan and observed baseline.

Detailed implemented routes, test mapping, deployment steps and remaining release blockers are in [learning-handoff.md](learning-handoff.md).

## Baseline and integration map

- [x] React/Vite single-page app in `src/App.jsx`; admin shell, navy theme, quiz and student-join components live under `src/components`.
- [x] Express routes in `server/app.js`, with public `/api/quizzes/:id?mode=student`, `/join/:id`, verification, claim, submission and result routes. These stay untouched.
- [x] Existing admin bearer auth in `server/auth.js`; students have durable directory IDs but no learning login. Add provisioned learner credentials without changing exam joining.
- [x] Indexed SQLite database `server/data/quizora.db` with transactional import from the original `quizora.json`; separate legacy and learning tables preserve the existing service contract and records.
- [x] Existing `extractDocument` handles PDF/DOCX/text. Gemini adapter lives in `server/pipeline/gemini.js`. Learning must validate evidence and approval separately from exam generation.
- [x] Docker serves Vite build and API together; `server/data` and `server/uploads` are mounted. Learning uses the same persistence volume.
- [x] Baseline: `node --test` finds zero tests. `node node_modules/vite/bin/vite.js build` fails because the local dependency install lacks `jspdf`. `pnpm build` initially attempts to replace `node_modules` without a TTY.

## Phase gates

- [x] 1. Foundation (P0 core): additive learning collections, student sign-in/provisioning, scoped academic entities, enrollment, admin navigation, permission and legacy route regression tests.
- [x] 2. Content (P0 core): source upload/extraction, reviewed versioned tree/resources, publish validation, protected source and reader, content tests.
- [x] 3. Assessment (P0 core): approved practice bank and blueprints, diagnostic, resume/autosave/submit, server scoring, attempt snapshot, manual grading and security tests.
- [x] 4. Adaptive (P0 core): deterministic mastery, progress, persistent study plan and staff analytics, weak-topic and coverage tests.
- [x] 5. Reinforcement (P1 core): revision schedule, flashcards, notes, bookmarks and source-grounded tutor, privacy and scheduling tests.
- [ ] 6. Hardening: full regression, mobile/accessibility review, build, deployment and backup documentation. Do not deploy without permission.

## Compatibility rules

Learning endpoints use `/api/learning`; the admin UI is a sibling workspace item. `/learning` is the public, read-only library for approved published lessons, while `/study` retains authenticated personal learning. Learner authentication is separate from exam join codes. Learning practice attempts and answer keys never enter legacy `quizzes` or `attempts`. Feature flag `LEARNING_ENABLED` defaults on in development and may be disabled in production for staged rollout.
