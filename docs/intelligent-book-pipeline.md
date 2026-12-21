# Intelligent book pipeline implementation

The 20 December 2026 specification is the requirements source. This page records verified repository choices and phase status. Quiz/exam endpoints and their legacy SQLite tables remain separate from `/api/learning` and indexed learning tables.

## Discovery and compatibility

- React/Vite 8, Express 5, Node 22+, SQLite schema version 1 before this pass; `npm test` passed 15 tests with one skipped OCR test. `npm run build` passed with existing bundle warnings.
- Existing book upload accepts PDF/DOCX/TXT, extracts native PDF text, selectively OCRs pages without usable text, and stores a draft source and job. Existing teacher review, practice, mastery, enrollment and public reader remain in use.
- The live local Microeconomics publication contains 22 weekly chapters. A verified backup was created under `tmp/backups/before-intelligent-pipeline-2026-12-20` before schema migration. No exam records or routes were changed.
- The specification proposes PostgreSQL, Prisma and Redis; the existing project uses indexed SQLite and in-process leased jobs. Infrastructure replacement has not been performed or claimed. Any future move must preserve exams and use a separately verified migration.

## Phase gates

- [x] **Phase 0, baseline:** inspected repository data, routes, tests, upload, study and worker structure; ran baseline tests.
- [x] **Phase 1, 12-week curriculum foundation:** additive SQLite schema version 2 and indexed `learning_curricula`; deterministic planner with three four-week blocks, learning/revision/final weeks, minute budgets, prerequisite ordering, evidence and coverage checks; staff generation, move and approval APIs with revision checks; faculty plan controls; published reader compatibility. Tests and build passed.
- [x] **Local Microeconomics publication:** reuploaded the permitted 526-page PDF into a new version through the LMS source endpoint, extracted every page, rebuilt 22 source-linked chapter lessons, and published a 12-week plan covering all chapters. The previous 22-week publication is retained as an archived version. Weeks 11 and 12 link back to chapters for review; assessment time is reserved but no assessment blueprint has been created.
- [ ] **Phase 2, ingest and evidence:** streaming upload/idempotency, page manifest and classification, bounded parser/OCR workers, normalized evidence spans and coverage checks.
- [ ] **Phase 3, structure:** chapter boundary reconciliation, topic extraction by chapter, side-by-side teacher evidence review and approval invalidation.
- [ ] **Phase 4, generation:** schema-validated Gemini tasks, provider budget/retry policy, source-span verifier, assessment coverage and teacher review.
- [ ] **Phase 5, publish and learner integration:** approved plan plus content publication, cohort assignment, month/week learner navigation and practice blueprint scope.
- [ ] **Phase 6, hardening:** durable stage checkpoints and outbox, cancel/retry/SSE, permission matrix, adversarial fixtures, load and staging restoration rehearsal.

The published 12-week curriculum reserves assessment minutes but has no approved weekly/monthly/final assessment blueprints. These are not represented as completed assessments. Chapter-level source links are available to authorized enrolled learners; topic and subtopic extraction is still open. Existing exam question pools and endpoints are unchanged. Production deployment requires separate user authorization.
# Learning hierarchy status

The Microeconomics book now has a new draft version with source-linked chapter → topic → subtopic headings extracted from numbered PDF sections. The published 12-week version remains chapter-level until faculty review and approve the new lessons and a revised 12-week plan. The public and faculty book views show the academic program → class/semester → subject → book tree, with actual learning material and assessment availability. Concepts, examples, flashcards, practice quizzes, topic/chapter/book/subject assessments are shown as unavailable when no approved record exists. The examination module and its routes remain separate.

## AI book pack

PDF upload in the faculty book editor requests automatic chapter generation. After extraction, faculty reviews the detected chapter outline. The worker then divides every chapter into bounded source-page chunks and queues Gemini jobs with at most two active calls. Each successful chunk creates source-evidenced draft lesson claims, flashcards, and MCQs. Faculty must review drafts before publication. On publication, approved MCQs can activate a practice quiz for each chapter; three or more approved MCQs also activate a chapter test. The published book is never changed by generation jobs. The workflow requires a configured Gemini API key. Existing drafts can be started with **Generate all chapter drafts**. Missing or unreadable source pages and failed jobs require faculty action.

