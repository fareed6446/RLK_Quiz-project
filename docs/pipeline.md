# Quizora document-to-quiz pipeline

This project keeps the existing React/Vite + Node/Express architecture and implements the master prompt as a staged backend workflow. The UI remains the teacher review surface; the server owns uploads, extraction, job state, and AI configuration.

## Runtime flow

```text
Teacher creates quiz
  -> POST /api/quizzes/:quizId/material (multipart PDF/DOCX)
  -> validate upload and persist Document + Job
  -> extract native PDF text or DOCX paragraphs
  -> detect image-only PDF pages
  -> OCR review gate when native text is unavailable
  -> classify document and detect chapters
  -> build topic/subtopic knowledge map
  -> teacher selects topics and question mix
  -> generate/edit MCQ + written questions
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
- `server/pipeline/processor.js`: stage transitions, persistence, OCR gate, and failure handling.
- `server/store.js`: development JSON persistence for documents and jobs; replace with PostgreSQL/Prisma for production.

## API contract

- `POST /api/quizzes/:quizId/material` — returns `202` with `{ document, job }`.
- `GET /api/documents` — list uploaded documents.
- `GET /api/documents/:documentId` — inspect extraction, analysis, topics, and OCR pages.
- `GET /api/jobs/:jobId` — poll stage and progress.

## Production hardening sequence

1. Add authentication, teacher/student roles, tenant isolation, and signed join tokens.
2. Move files to object storage and JSON persistence to PostgreSQL.
3. Run processor jobs in Redis-backed workers so OCR and generation survive restarts.
4. Add server-side OCR (for example, a managed OCR service or a worker with Tesseract) and return source-page citations.
5. Add question-generation, independent verification, deduplication, export, and audit-log jobs.
6. Add rate limits, MIME/size validation, malware scanning, retention policies, and observability.

