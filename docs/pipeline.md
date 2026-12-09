# Quizora document-to-quiz pipeline

This project keeps the existing React/Vite + Node/Express architecture and implements the master prompt as a staged backend workflow. The UI remains the teacher review surface; the server owns uploads, extraction, job state, and AI configuration.

## Runtime flow

```text
Teacher creates quiz
  -> POST /api/quizzes/:quizId/material (multipart multi-file upload)
  -> validate every upload and persist Document + Job
  -> persist the complete combined source text on the server
  -> extract native PDF text or DOCX paragraphs when supported
  -> use browser OCR text for scanned/unsupported files when supplied
  -> detect image-only PDF pages
  -> OCR review gate only when no readable source text is available
  -> classify document and detect chapters
  -> build topic/subtopic knowledge map
  -> teacher selects topics and question mix
  -> collect related outside subject knowledge for selected topics
  -> generate/edit MCQ + written questions from source plus outside knowledge
  -> verify/deduplicate questions
  -> launch quiz + QR join link
  -> student submits answers
  -> grade objective items and send written answers for AI/manual review
  -> publish result and update admin dashboard
```

## Job stages

`uploaded -> validating -> extracting -> ocr -> classifying -> detecting_chapters -> mapping_knowledge -> generating_questions -> verifying_questions -> completed`

`needs_review` is an intentional terminal gate for scanned documents or AI fallback output. A scanned PDF is not treated as readable text: its document record contains `extraction.ocrPages`, and the job tells the UI exactly which pages need OCR before topic generation.

## Current Node modules

- `server/pipeline/extractor.js`: PDF.js native extraction and Mammoth DOCX extraction with page/element IDs.
- `server/pipeline/analyzer.js`: local topic fallback with teacher-review flag.
- `server/pipeline/gemini.js`: one server-side Gemini adapter for structured topic extraction. The API key never reaches the browser.
- `server/pipeline/processor.js`: stage transitions, server source persistence, OCR gate, and failure handling.
- `server/store.js` and `server/sqlite-store.js`: indexed SQLite persistence for documents, jobs, exams, and learning records; source text remains in `server/data/sources`.

## API contract

- `POST /api/quizzes/:quizId/material` — returns `202` with `{ document, job }`.
- `GET /api/documents` — list uploaded documents.
- `GET /api/documents/:documentId` — inspect extraction, analysis, topics, and OCR pages.
- `GET /api/jobs/:jobId` — poll stage and progress.

## Production hardening sequence

1. Add authentication, teacher/student roles, tenant isolation, and signed join tokens.
2. If scaling beyond one container, evaluate object storage and a shared database in place of local files and SQLite.
3. Run processor jobs in Redis-backed workers so OCR and generation survive restarts.
4. Add server-side OCR (for example, a managed OCR service or a worker with Tesseract) and return source-page citations.
5. Add question-generation, independent verification, deduplication, export, and audit-log jobs.
6. Add rate limits, MIME/size validation, malware scanning, retention policies, and observability.

