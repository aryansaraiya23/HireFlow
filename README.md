# HireFlow

**HireFlow** is a full-stack, dual-sided recruitment platform designed to connect candidates and recruiters through explainable semantic matching, real-time communication, concurrency-safe application workflows, and automated offer management.

> **Project Status:** M11 Complete & Accepted, plus **Company-Scoped Messaging, Recruiter-Removal & Application-Notification Security Fixes** verified (`34/34` tests on `hireflow-test`; migration `0014` applied in production). Application code changes are **not yet deployed** — deployment remains part of **M14**.

---

## Problem Being Solved

Modern recruitment workflows suffer from several common gaps:
1. **Keyword-only filtering:** Traditional Applicant Tracking Systems (ATS) rely on exact keyword matches, missing qualified candidates whose experience is phrased differently, and rarely explain *why* a candidate was ranked highly.
2. **Fragmented communication:** Candidates and recruiters juggle email threads, external chat tools, and static status portals, leading to missed interview/OA links and poor visibility.
3. **Unreliable state transitions:** Concurrent recruiter actions on an application (e.g., two recruiters updating status simultaneously or accepting an offer while a job is closing) can cause race conditions and inconsistent audit trails.
4. **Manual onboarding friction:** Parsing resumes into structured profiles, scheduling interviews/OAs, generating formal offer letters, and closing filled roles are often disconnected manual steps.

HireFlow addresses these problems in a single cohesive platform built as a **modular monolith** with strict ₹0 operational cost constraints.

---

## Main Features

### For Candidates
- **Profile & Resume Extraction:** Create and manage professional profiles; upload PDF resumes (max `2 MB`, stored privately in PostgreSQL `bytea`) to extract structured profile data (skills, experience, education) for review, editing, and controlled merging.
- **Job Discovery & Application Tracking:** Browse and search open roles, apply with one click, and track real-time application progress with a full status timeline.
- **Real-Time Communication:** Direct, persistent in-app messaging with recruiters.
- **Interviews, OAs & Calendar:** Receive interview/Online Assessment (OA) links, in-app reminders, and calendar exports (`.ics` / Google Calendar links).
- **Offer Letters:** View, download (PDF), and accept or decline formal offer letters.

### For Recruiters
- **Company & Job Management:** Manage recruiter/company profiles and publish, edit, or close job openings.
- **Semantic Candidate Matching:** Search candidates and rank applicants using hybrid semantic + structured matching with **explainable evidence** (matching skills, relevant experience snippets, and score breakdown).
- **Concurrency-Safe Pipeline:** Update application statuses with optimistic concurrency control and an immutable status history audit trail.
- **Direct Messaging & Scheduling:** Message candidates in real time and share OA/interview links with automated reminders.
- **Automated Offer & Closure Workflow:** Issue secure PDF offer letters; accepting an offer automatically closes the associated job opening and records the transition atomically.

---

## Proposed Technology Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Frontend** | React, TypeScript, Vite, Tailwind CSS | Fast developer experience, strict type safety, and utility-first styling. |
| **UI Components** | shadcn/ui, Lucide Icons | Accessible, copy-pasteable components with zero runtime lock-in. |
| **Backend** | Node.js, Express, TypeScript | Unified TypeScript stack in a clean modular monolith architecture. |
| **Database & Vector Search** | PostgreSQL + `pgvector` (Neon Free Tier recommended) | Relational integrity + vector similarity search in one database; avoids Render Postgres 30-day free-tier expiry. |
| **ORM** | Drizzle ORM | Lightweight, type-safe SQL-first ORM with clean migration support and low memory overhead. |
| **Authentication** | HTTP-only Cookie Auth (proxied via Vercel `/api` rewrite) + Short-lived WS Token | Prevents XSS token theft while avoiding cross-site cookie blocking between Vercel and Render. |
| **Real-Time** | Socket.IO | Reliable WebSocket + fallback transport for messaging and live status notifications. |
| **AI / Matching** | Provider-agnostic Adapter (`EmbeddingProvider` / `ExtractionProvider`) | Decouples business logic from any single AI vendor; primary candidate is Gemini API Free Tier with deterministic fallback. |
| **PDF Generation** | `pdfkit` / `pdf-lib` (lightweight Node.js) | Generates offer letters without headless browser overhead (fits Render's 512 MB RAM limit). |
| **Testing** | Vitest, Supertest, Playwright | Unit/integration tests, API contract tests, and end-to-end browser verification. |

---

## Planned Deployment (₹0 Budget)

- **Frontend:** [Vercel](https://vercel.com/) (Hobby Plan — free for personal/portfolio projects).
- **Backend:** [Render](https://render.com/) (Free Web Service — 512 MB RAM, 750 hrs/month, spins down after 15 min inactivity).
- **Database:** [Neon](https://neon.tech/) (Free Tier — persistent PostgreSQL with `pgvector`, 1 GB storage, no 30-day deletion) — *pending final approval over Render's 30-day expiring Postgres*.
- **File Storage:** Candidate resumes are stored privately in **Neon PostgreSQL `bytea`** (`candidate_resumes`, PDF only, max `2 MB`, immutable versions). Storage strategy for future generated offer PDFs remains pending deployment planning (Render's local disk is ephemeral).

---

## Local Development Setup (M1)

### Prerequisites
- Node.js `>= 20.0.0` (verified on `v24.14.0`) and npm (`11.9.0`)

### Environment Files
Copy the example environment files before customizing local values:
- Backend: [`server/.env.example`](server/.env.example) → `server/.env`
- Frontend: [`client/.env.example`](client/.env.example) → `client/.env`

### Authentication & Security (M4)
1. Generate a strong random `JWT_SECRET` (at least 32 characters) and add it to `server/.env` (see [`server/.env.example`](server/.env.example)):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
   *(The server intentionally refuses to start if `JWT_SECRET` is missing or weak.)*
2. Auth endpoints (all backed by HTTP-only `hireflow_token` cookies and Argon2id password hashing):
   - `POST /api/auth/candidate/register` & `POST /api/auth/recruiter/register`
   - `POST /api/auth/login` & `POST /api/auth/logout`
   - `GET /api/auth/me` (session restoration)
   - `GET /api/auth/candidate/check` & `GET /api/auth/recruiter/check` (RBAC checks)

### Resume Storage, Viewing & Profile Extraction (M11)
- **Storage & Immutable Versioning (Migrations `0012` & `0013`):**
  - PDF-only resumes (`<= 2 MB`, validated server-side via `%PDF-[12].\d` header, `%%EOF` marker, MIME type, filename, and SHA-256 hash) are stored directly in PostgreSQL `bytea` (`candidate_resumes`) — no local disk, public URLs, external storage, DOCX support, or OCR.
  - Database trigger `candidate_resumes_immutable_trg` (`BEFORE UPDATE`, raising `P0001`) enforces immutability of bytes and metadata. Every upload inserts a new version and hard-deletes the previous version only when no application references it; referenced versions are always preserved.
  - Composite foreign keys (`ON DELETE NO ACTION`) ensure `candidate_profiles.current_resume_version_id` and `applications.resume_version_id` can reference only the owning candidate's own resume rows. Multiple applications may share a single version without duplicating bytes.
- **API Endpoints (`/api/resumes/*`):**
  - `GET /api/resumes/me` — candidate's current resume metadata (never returns PDF bytes in JSON)
  - `POST /api/resumes/me` — upload/replace current resume (`multipart/form-data` field `file`, `20 / 15 min` user-keyed rate limit)
  - `DELETE /api/resumes/me` — remove current resume (sets pointer `NULL`; hard-deletes if unreferenced, preserves if referenced)
  - `GET /api/resumes/me/view` & `GET /api/resumes/me/download` — private candidate `inline` / `attachment` PDF streaming
  - `GET /api/resumes/applications/:applicationId/view` & `/download` — accessible only to the owning candidate or an active recruiter of the owning company; always serves the exact `applications.resume_version_id` snapshotted at application time (never the candidate's newer current resume). No raw `/:versionId` endpoint exists.
  - `POST /api/resumes/me/extract` — candidate-triggered extraction (`10 / 15 min` rate limit, in-flight lock `409 EXTRACTION_IN_PROGRESS`, post-extraction freshness check `409 STALE_RESUME_VERSION`)
- **Security Headers & Application Snapshotting:**
  - Private PDF streams set `Content-Type: application/pdf`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store, max-age=0, must-revalidate`, `Pragma: no-cache`, `Expires: 0`, `Cross-Origin-Resource-Policy: same-site`, and RFC 5987 `Content-Disposition` filenames.
  - `POST /api/applications` snapshots `current_resume_version_id` atomically under `jobs` → `resume:<userId>` lock ordering. `GET /api/applications/me` and `GET /api/jobs/:jobId/applications` include metadata-only `uploadedResume`.
- **Extraction, Explicit Consent & Privacy Disclosures:**
  - Uploading never auto-extracts. Text extraction runs via `unpdf` inside an isolated Node.js Worker Thread (V8 `resourceLimits`: `128 MB` old-gen / `16 MB` young-gen / `4 MB` stack; `10s` hard timeout calling `worker.terminate()`; max `2` concurrent workers; max `15` pages; max `50,000` chars; scanned/image-only PDFs rejected with `422 SCANNED_OR_UNREADABLE_PDF` while remaining valid uploads).
  - Candidates explicitly choose `processingMode`: **`gemini`** (requires `geminiConsentAccepted: true`, else `400 GEMINI_CONSENT_REQUIRED`) or **`deterministic`** (local only; never calls Gemini even when `GEMINI_API_KEY` is configured).
  - Before calling Gemini (`gemini-3.5-flash-lite`), emails, URLs/social links, phone numbers, addresses, known candidate names, and standalone header names are redacted (`20,000`-char cap). Because Google Gemini Free Tier may use submitted content to improve Google's products, the UI displays an explicit disclosure before consent, and `privacyNotice.geminiRequestSent` accurately reports whether redacted text was sent (including when a call later fails with HTTP errors, timeout, invalid JSON, or Zod validation failure).
- **Deterministic Fallback, Normalization, Warnings & Diagnostics:**
  - Failures (`missing_api_key`, `quota_exceeded`, `model_unavailable`, `timeout`, `provider_error`, `invalid_response`) fall back cleanly to local deterministic extraction (including pipe-delimited headers like `Software Engineer | Example Technologies | 2022 - 2025`).
  - `normalizeGeminiSuggestions()` sanitizes Gemini payloads before strict Zod validation: converts `null` optional strings to `""`, trims oversized text/lists to schema limits, **never truncates** experience dates (`20` chars) or education years (`10` chars — extracting a single distinct 4-digit year or clearing), skips incomplete entries while preserving valid ones, strips unknown keys, and returns user-facing `warnings`.
  - Sanitized server diagnostics log only `reason`, optional `httpStatus`, and Zod `{ path, code }` — never resume text, PII, prompts, response bodies, or API keys.
- **Controlled Profile Merge & M10 Embedding Preservation:**
  - `PUT /api/profiles/candidate/me` preserves backward compatibility for manual edits. Extraction-based saves require `expectedResumeVersionId` alongside `resumeSuggestions`, atomically locking the resume state (`409 STALE_RESUME_VERSION` with zero writes if the resume changed). Summary is `replace`-only; Skills, Experience, and Education support `append` (default) or `replace` with exact deduplication while preserving unselected fields verbatim. No-op merges skip clearing embeddings and skip `triggerCandidateEmbeddingSync`, preserving M10 embeddings.
- **Frontend:** `CandidateResumeSection` and `ResumeExtractionModal` are embedded on `/candidate/profile`; `ResumeViewerModal` supports private viewing; recruiters access application-linked resumes directly from `/recruiter/jobs/:jobId/applicants`.

### Company-Scoped Messaging & Notification Security
- **Per-Company Conversation Uniqueness (Migration `0014`):** `conversations_type_company_pair_uidx (type, company_id, participant_pair_key)` ensures one conversation per `(candidate, recruiter, company)` pair while keeping separate threads when the same recruiter contacts the same candidate from another company. Cross-company application linking and ambiguous merged threads are rejected/isolated rather than merged.
- **Recruiter Removal & Candidate Read-Only History:** Recruiters must hold `company_members.status = 'active'` for the conversation's company to list, read, send, mark-read, receive notifications, or join Socket.IO rooms for both `recruiter_internal` and `candidate_recruiter` conversations. Member removal evicts the recruiter from all company conversation rooms. Candidates retain full historical read-only access with sending disabled and see `"This recruiter is no longer at this company."` (or an ambiguity notice if a thread references multiple companies).
- **Application Notifications:** New application and withdrawal `application_update` notifications target only currently active company recruiters via `user:<userId>` Socket.IO rooms. Historical `new_message` and `application_update` notifications for former companies are hidden across list, preview, pagination, unread counts, read-all/read-by-ID (`403`), and delete-all/delete-by-ID (`403`) without deleting database rows.
- **Re-Addition Behavior:** Re-adding a recruiter to the same company restores active access to their existing unambiguous conversations and eligible historical notifications (including messages present from their absence), because HireFlow does not track membership periods.

### Semantic Search & Matching (M10)
- **Candidate Search & Recommendations:** Candidates can browse open jobs using keyword search or semantic search (`mode=semantic`), receive personalized profile-based recommendations on empty queries, search by company name (resolved dynamically from PostgreSQL), and view/respond to recruiter job invitations (`/candidate/invitations`).
- **Recruiter Discovery & Ranking:** Active company recruiters can search discoverable candidates with natural-language queries and structured filters (`/recruiter/candidates`), rank discoverable candidates against a company job (`GET /api/jobs/:jobId/matches`), and sort applicants by contextual match score (`/recruiter/jobs/:jobId/applicants`).
- **Embeddings & pgvector:** Role-focused, PII-free 768-dimensional embeddings are generated asynchronously via Gemini (`gemini-embedding-001`) and stored in PostgreSQL (`pgvector`) with hash-based freshness checks so stale vectors are never used for scoring.
- **Structured Filters + Semantic Relevance:** Hard filters (company, mandatory location, work mode, employment type, experience bounds, explicit skill filters) execute before ranking, while preferred locations boost scores without excluding candidates. Exact SQL-side cosine similarity (`1 - (embedding <=> $vec::vector)`) is computed in PostgreSQL to avoid transferring full 768-float vectors for every result row and avoid approximate ANN omissions.
- **Calibrated Scores & Deterministic Fallback:** Raw cosine similarity is mapped through separate space-specific calibration bands (`queryToJob`, `queryToCandidate`, `candidateToJob`) into relative 0–100 relevance scores (not probabilities), paired with explainable skill/experience evidence (including negation checks and clinical vs. cloud `GCP` disambiguation). When Gemini is unavailable or embeddings are pending, failed, missing, stale, or model-incompatible, search falls back cleanly to deterministic matching.
- **Privacy Defaults:** Candidate discoverability and recruiter invitations are **opt-in** (`availability = 'not_looking'`, `is_discoverable = false`, `allow_invitations = false` by default). Candidates can always search and apply for jobs without opting in, and private contact details are never exposed in discovery results.
- **Deferred Scaling:** Approximate HNSW top-K ANN retrieval is **not** currently enabled — it is intentionally deferred until real dataset scale justifies the recall/latency trade-offs. See [Limitations](#limitations) below for known unresolved issues and diagnostic-evaluation caveats.

### Company Directory, Account/Job Deletion & Vacancies (M7)
- **Company Directory** (authenticated, public company info & active recruiters only):
  - `GET /api/companies` — browse/search companies (`q`, `industry`, `location`, paginated)
  - `GET /api/companies/:companyIdOrSlug` — company profile, open jobs, and active recruiters (no private emails/phones or pending/rejected members)
- **Account Deletion** (transactional + JWT `tokenVersion` invalidation):
  - `GET /api/auth/account/deletion-status` — checks whether recruiter must transfer company admin ownership
  - `DELETE /api/auth/account` — requires `'DELETE'` confirmation + password verification; permanently deletes candidate profile & applications (preserving jobs/other candidates), while recruiter deletion preserves jobs & applications
- **Job Deletion & Vacancies:**
  - `totalVacancies` (`>= 1`, default `1`) on jobs
  - `DELETE /api/jobs/:jobId` — race-safe permanent deletion (`SELECT ... FOR UPDATE`) of `draft`, `open`, or `closed` jobs only when `0` applications exist (`409 JOB_HAS_APPLICATIONS` otherwise, directing recruiters to close the job instead to preserve application history). Deleting a zero-application job also atomically removes only that job's stale `job_invitation` notifications while preserving unrelated notifications, conversations, and messages.
  - **Closing & Reopening:** Closing a job (`PATCH /api/jobs/:jobId/close`) blocks new applications and invitations (`409 JOB_NOT_OPEN`), preserves existing applications/history and pending invitations (accepting while closed returns `409 JOB_NOT_OPEN`; declining remains allowed), and hides the job from search/directory. Reopening (`PATCH /api/jobs/:jobId/publish`) preserves `publishedAt`, clears `closedAt`, and restores unexpired pending invitations while leaving expired invitations expired. Applied candidates retain read-only access to closed job details (`GET /api/jobs/:jobId`); non-applicants continue receiving `404`.
- **Frontend Routes:**
  - `/companies` & `/companies/:companyIdOrSlug` — Company Directory and Company Detail pages
  - Danger Zone (`DeleteAccountModal`) on `/candidate/profile` and `/recruiter/profile`

### Jobs & Applications (M6)
- **Recruiter Job Management** (requires active company membership):
  - `GET /api/jobs/company/me` — list company jobs with applicant counts
  - `POST /api/jobs` — create `draft` job (company & creator derived server-side)
  - `PUT /api/jobs/:jobId` — edit `draft`/`open` job fields
  - `PATCH /api/jobs/:jobId/publish` (`draft → open`) & `PATCH /api/jobs/:jobId/close` (`open → closed`)
  - `GET /api/jobs/:jobId/applications` — view applicants for a company job
- **Authenticated Search & Candidate Applications:**
  - `GET /api/jobs` & `GET /api/jobs/:jobId` — keyword/filter search (`q`, `location`, `workMode`, `employmentType`, `skill`, `minExp`, `maxExp`, paginated default 20 / max 50)
  - `POST /api/applications` — apply to `open` job (requires completed candidate profile, locks job row `FOR UPDATE`, prevents duplicates via DB unique index)
  - `GET /api/applications/me` — list candidate's own applications
- **Frontend Routes:**
  - `/jobs` & `/jobs/:jobId` — Authenticated job board, search/filters, and job detail/apply flow
  - `/candidate/applications` — Candidate's submitted applications
  - `/recruiter/jobs` & `/recruiter/jobs/:jobId/applicants` — Company job management & applicant viewer

### Profiles & Companies (M5)
- **Profile APIs** (role-protected & ownership-enforced):
  - `GET /api/profiles/candidate/me`, `POST /api/profiles/candidate/me`, `PUT /api/profiles/candidate/me`
  - `GET /api/profiles/recruiter/me`, `POST /api/profiles/recruiter/me`, `PUT /api/profiles/recruiter/me`
- **Company & Membership APIs** (recruiter-only, company-centric):
  - `GET /api/companies/search?q=...` — search existing companies
  - `GET /api/companies/me` — recruiter's membership status (and shared company details only when `active`)
  - `POST /api/companies` — atomically creates company + `active` `admin` membership
  - `POST /api/companies/:companyId/join` — submits `pending` membership request (max 1 active/pending membership per recruiter)
  - `PUT /api/companies/:companyId`, `GET /api/companies/:companyId/members`, `PATCH /api/companies/:companyId/members/:memberId` — active company admin management
- **Frontend Routes:**
  - `/candidate/profile` & `/recruiter/profile` — Personal profile creation, editing, and display
  - `/recruiter/company` — Company onboarding (create or request to join), pending/rejected states, and admin team/company management

### Frontend Routes (M2 & M4)
- `/` — HireFlow Landing Page (with live `/api/health` status badge)
- `/auth` — Candidate / Recruiter Role Selection
- `/candidate/login` & `/candidate/signup` — Candidate Authentication
- `/recruiter/login` & `/recruiter/signup` — Recruiter Authentication
- `/candidate/dashboard` & `/recruiter/dashboard` — Role-protected dashboard shells
- `/forgot-password` — Forgot Password UI Placeholder

### Database & Migrations (M3)
1. Copy [`server/.env.example`](server/.env.example) to `server/.env` and set `DATABASE_URL` to your Neon PostgreSQL connection string (`?sslmode=require`).
2. Generate and apply Drizzle migrations:

```powershell
# Generate SQL migrations from server/src/db/schema.ts
npm.cmd run db:generate

# Apply pending migrations to Neon PostgreSQL
npm.cmd run db:migrate

# Optional: inspect database via Drizzle Studio
npm.cmd run db:studio --workspace=server
```

3. Verify database connectivity:
   - `GET /api/health` — returns API status plus `database` (`connected`, `unconfigured`, or `error`).
   - `GET /api/health/db` — returns `200` when connected or `503` with diagnostic code/message when unconfigured or unreachable.

### Commands (Windows PowerShell)
> **Note:** If PowerShell blocks `npm` (`npm.ps1 cannot be loaded because running scripts is disabled`), use `npm.cmd` instead.

```powershell
# Install workspace dependencies
npm.cmd install

# Run both backend (port 5000) and frontend (port 5173) concurrently
npm.cmd run dev

# Type-check both workspaces
npm.cmd run typecheck

# Run backend automated tests (Vitest + Supertest)
npm.cmd run test --workspace=server

# Build backend and frontend for production
npm.cmd run build
```

---

## Limitations

Known unresolved limitations in the current search and matching implementation:

- **No membership-period history for recruiter access:** Authorization for company conversations and recruiter notifications (`new_message`, `application_update`) is evaluated against current `company_members.status = 'active'`. Re-added recruiters regain access to existing company conversations and eligible historical notifications from earlier membership periods (including messages sent during absence).
- **Sparse-profile embedding inflation and generic-profile ranking:** Candidate profiles with only a short generic summary (no skills, experience, or education) can sit near the center of the embedding space and receive higher raw cosine similarity than complete profiles—sometimes ranking above relevant candidates on broad queries (e.g., leadership/management) or drifting above zero on unrelated queries. Sparse-profile confidence damping reduces this effect below `0.35` completeness, but does not fully eliminate it.
- **Substring-matching risks in structured skill filters:** Structured SQL skill filters (`ILIKE '%<skill>%'`) can still produce false matches on short or overlapping skill names such as `Go` (e.g., `MongoDB`, `Google Ads`), `R`, `Java` vs. `JavaScript`, and `SQL` vs. `NoSQL`.
- **Limited evaluation coverage:** The existing synthetic held-out evaluation sets (26 job-search pairs and 120 recruiter candidate-discovery pairs) are diagnostic baselines, not proof of production-wide ranking quality across large real-world corpora or diverse hiring domains.

---

## Documentation Index

- [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md) — Functional, non-functional requirements, user workflows, and strict ₹0 constraints.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System design, database direction, auth, real-time, AI adapter architecture, and free-tier trade-offs.
- [`docs/MILESTONES.md`](docs/MILESTONES.md) — Phased roadmap from M0 to final deployment and verification.
- [`PROJECT_STATUS.md`](PROJECT_STATUS.md) — Current progress, decisions log, risks, and open questions.
