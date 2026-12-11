# 🎓 RLKG Exams — Rashid Latif Khan Group assessment system

Learning Management implementation and rollout status: [engineering handoff](docs/learning-handoff.md).

To add original sample learning content to an existing **local** SQLite database, run `npm run seed:learning-demo`. The script is repeatable: it adds three published sample books with two weeks each, lessons, practice questions, and flashcards. It also adds week plans to previously seeded sample books. Sample source files and the database remain under ignored `server/data`. The seed refuses to run with `NODE_ENV=production`.

In Learning Management, open a draft book under **Content and questions**. Add weeks in **Weekly learning plan**, then assign each root chapter or topic to a week in the node form. Child topics inherit their parent’s week. Every visible root node must have a week before a book with a week plan can be published. Published book versions keep their week plan; **Create next draft** copies it for further editing. Existing books without a week plan continue to show their original contents.

**Create. Learn. Test. Improve.**

RLKG Exams (originally Quizora) is a web-based quiz management platform built with React and Node.js. It helps educators create, manage, and conduct timed quizzes from study materials such as PDF, DOCX, PPT, TXT, and Markdown documents.

Using AI-powered document analysis, RLKG Exams identifies topics and subtopics from uploaded learning materials, helping administrators create structured quizzes with multiple-choice and written questions.

---

## ✨ Key Features

### 📚 Document Management
- Upload PDF, DOCX, PPT, TXT, and Markdown study materials.
- Extract text and content from supported document formats.
- Detect image-only PDF pages for OCR review.
- Analyze uploaded study material to identify topics and subtopics.
- Support multiple documents for quiz preparation.

### 🤖 AI-Powered Analysis
- Gemini API integration for document analysis.
- Automatically discover topics and subtopics.
- Organize learning material into a structured knowledge map.
- Support AI-assisted question generation.
- Keep AI-generated questions subject to administrator review.

### 📝 Quiz Management
- Create and manage quizzes through an administration interface.
- Configure multiple-choice questions (MCQs).
- Configure written or subjective questions.
- Set question counts for individual topics and subtopics.
- Configure time allowances for questions.
- Publish quizzes for student participation.

### ⏱️ Student Quiz Experience
- Shareable quiz joining URL.
- QR-style joining visual.
- Timed question experience.
- Student answer submission.
- Quiz attempt tracking.

### 📊 Results & Reporting
- Review submitted student attempts.
- Track quiz performance.
- View score averages.
- Manage quiz results through the Results area.

---

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| React | Frontend user interface |
| Vite | Development server and build tool |
| Node.js | Backend runtime |
| Express.js | REST API |
| Gemini API | AI-powered document analysis |
| pnpm | Package management |
| JSON | Development data persistence |

---

## 📁 Project Structure

```text
Quizora/
│
├── docs/
│   └── pipeline.md
│
├── server/
│   ├── data/
│   │   ├── quizora.db
│   │   └── quizora.json  (pre-migration backup)
│   ├── pipeline/
│   │   └── gemini.js
│   ├── uploads/
│   └── ...
│
├── src/
│   ├── components/
│   ├── pages/
│   ├── ...
│
├── public/
├── .env.example
├── .gitignore
├── package.json
├── pnpm-lock.yaml
├── vite.config.ts
└── README.md
```

*Note: The structure above highlights the main project areas; individual files and folders may vary.*

---

## 🚀 Getting Started

### Prerequisites

Make sure the following tools are installed:

- [Node.js](https://nodejs.org/)
- [pnpm](https://pnpm.io/)
- [Git](https://git-scm.com/)

### 1. Clone the Repository

```bash
git clone https://github.com/fareed6446/RLK_Quiz-project.git
```

### 2. Navigate to the Project

```bash
cd RLK_Quiz-project
```

### 3. Install Dependencies

```bash
pnpm install
```

### 4. Configure Environment Variables

Copy the example environment file:

```bash
cp .env.example .env.local
```

Add your Gemini API configuration:

```env
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_gemini_model
```

**Important:** Keep API keys private. Never commit `.env` or `.env.local` files to GitHub.

### 5. Start the Backend Server

```bash
pnpm server
```

The Express API runs at:

```text
http://localhost:3001
```

### 6. Start the Frontend

Open another terminal and run:

```bash
pnpm dev
```

The Vite development server will display the local application URL in the terminal.

### 7. Build for Production

```bash
pnpm build
```

The production frontend bundle is generated in:

```text
dist/
```

---

## 🔑 Environment Variables

| Variable | Description |
|---|---|
| `GEMINI_API_KEY` | Gemini API key used by the backend |
| `GEMINI_MODEL` | Gemini model identifier |
| `VITE_API_URL` | API base URL when using a separately hosted backend |
| `SMTP_HOST` | SMTP server hostname used to email student results |
| `SMTP_PORT` | SMTP server port, usually `587` or `465` |
| `SMTP_SECURE` | Set to `true` for SSL/TLS SMTP connections, usually with port `465` |
| `SMTP_USER` | SMTP account username |
| `SMTP_PASS` | SMTP account password or app password |
| `MAIL_FROM` | Optional sender address; defaults to `SMTP_USER` |

The Gemini API key must remain server-side and should never be exposed in frontend code.

## 🐳 Docker

Copy `.env.docker.example` to `.env`, fill in the values, then run `docker compose up -d --build`.
The app listens on `127.0.0.1:3001` and is meant to sit behind a reverse proxy (Caddy).
Admin accounts are created only from the server:

```bash
docker compose exec quizora node server/create-admin.js create "Full Name" admin@example.com "StrongPassword"
```

Full VPS steps: see [`DEPLOY.md`](DEPLOY.md).

---

## 🔄 Document-to-Quiz Processing Pipeline

Quizora uses a structured processing pipeline to convert uploaded study materials into quiz-ready content.

### Processing Stages

```text
Uploaded Document
       │
       ▼
    Validating
       │
       ▼
    Extracting
       │
       ▼
       OCR Review
       │
       ▼
    Classifying
       │
       ▼
 Detecting Chapters
       │
       ▼
 Mapping Knowledge
       │
       ▼
 Generating Questions
       │
       ▼
 Verifying Questions
       │
       ▼
    Completed
```

### Pipeline Capabilities

- PDF native text extraction.
- DOCX paragraph extraction.
- Detection of image-only PDF pages.
- OCR review identification.
- Gemini-powered topic extraction.
- Topic and subtopic mapping.
- Question generation and verification stages.
- Document metadata and job progress tracking.

For detailed technical documentation, see [`docs/pipeline.md`](docs/pipeline.md).

---

## 🔌 Backend API

The Express API runs on port `3001`.

### Health Check

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Check API availability |

### Quiz Management

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/quizzes/:quizId` | Retrieve quiz information |
| PUT | `/api/quizzes/:quizId` | Update quiz information |

### Quiz Materials

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/quizzes/:quizId/material` | Upload and process quiz material |

### Quiz Attempts

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/quizzes/:quizId/attempts` | Retrieve quiz attempts |
| POST | `/api/quizzes/:quizId/attempts` | Submit a quiz attempt |

### Document Management

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/documents` | List uploaded documents |
| GET | `/api/documents/:documentId` | Retrieve document details |
| GET | `/api/jobs/:jobId` | Retrieve processing job progress |

The Vite development server proxies `/api` requests to the backend on port `3001`.

---

## 💾 Data Storage

Quizora stores exam, student, admin, and learning records in indexed SQLite tables at:

```text
server/data/quizora.db
```

On first access, an existing `server/data/quizora.json` is imported in one SQLite transaction. The JSON file remains untouched as a migration backup. After import, only the `.db` file is authoritative. Set `DATABASE_PATH` to change the SQLite file location; the legacy JSON is read from the same directory during migration.

The database includes:

- Quiz information.
- Document metadata.
- Extracted pages and elements.
- Topic and subtopic maps.
- Processing job progress.
- Quiz attempts and learning module records.

The existing `server/data` Docker volume persists the database and learning sources. Back up `quizora.db` together with `server/data/learning-sources` and `server/uploads`; stop the service or use a SQLite-aware backup to obtain a consistent snapshot. The original JSON is only a pre-migration backup.

Run `node server/check-db.js` to check SQLite integrity, schema version, table counts, and indexes.

---

## 🔐 Production Development Roadmap

The current implementation provides an MVP foundation. The following integrations are required to make Quizora a production-ready, multi-user platform.

| Feature | Planned Implementation |
|---|---|
| Authentication | Secure login and registration |
| Role Management | Admin and student permissions |
| Database | PostgreSQL |
| File Storage | Cloud object storage |
| Document Processing | Dedicated extraction and OCR worker |
| AI Integration | Topic extraction and question generation |
| AI Grading | Automated subjective answer evaluation |
| QR Code | Real QR code generation |
| Quiz Security | Server-side timers and access control |
| Autosave | Automatic student answer saving |
| Audit Logging | Activity and administrative logs |
| Reporting | Advanced performance analytics |

### Important Quality Control

AI-generated questions should always pass through an administrator review process before publication.

Each question should retain its source-document and page references to make verification easier.

---

## 📖 Documentation

For additional technical information, refer to:

- [`docs/pipeline.md`](docs/pipeline.md) — Document processing pipeline, job stages, API contract, and production hardening plan.

---

## 👨‍💻 Development

To contribute to the project:

1. Clone the repository.
2. Install dependencies using `pnpm install`.
3. Create your local environment configuration.
4. Run the backend and frontend.
5. Make your changes and test them.
6. Submit your changes through a pull request.

---

## 📄 License

License information will be added when the project license is finalized.

---

<p align="center">

**Quizora — Making Assessment Smarter with AI.**

Built with ❤️ for modern education.

</p>
