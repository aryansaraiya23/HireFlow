# HireFlow — Development Roadmap & Milestones

Each milestone produces a working, verifiable increment. No milestone is marked complete until its acceptance criteria are tested and verified.

---

## Milestone Dependency Graph

`M0 (Docs & Architecture)` → `M1 (Repo Setup, Auth & DB)` → `M2 (Profiles, Jobs & Resume Parsing)` → `M3 (Semantic & Explainable Matching)` → `M4 (Applications, Audit Trail & Concurrency)` → `M5 (Real-Time Chat, Interviews & Reminders)` → `M6 (PDF Offers & Auto-Closure)` → `M7 (E2E Testing, Hardening & Free-Tier Deployment)`

---

## M0: Requirements Analysis, Architecture & Technical Foundation *(Current)*
- **Goal:** Establish requirements, evaluate ₹0 stack constraints, design system architecture, and document risks/open decisions.
- **Deliverables:** `README.md`, `docs/REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/MILESTONES.md`, `PROJECT_STATUS.md`.
- **Dependencies:** None.
- **Acceptance Criteria:** All 5 documentation files created, consistent, and reviewed/approved by the user before M1 begins.

---

## M1: Repository Scaffolding, Database & Authentication
- **Goal:** Set up the monorepo/workspace structure, PostgreSQL + Drizzle ORM schema foundation, and secure HTTP-only cookie authentication with RBAC.
- **Deliverables:**
  - Frontend (`React + Vite + TS + Tailwind + shadcn/ui`) and Backend (`Express + TS + Drizzle`) scaffolding.
  - Database connection + initial `users` and `sessions` migrations.
  - Auth endpoints (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/socket-token`).
  - Frontend login/register pages and protected role-based routes.
  - Vitest + Supertest integration tests for auth & RBAC.
- **Dependencies:** M0 approval + finalized DB provider & package manager choice.
- **Acceptance Criteria:** Users can register/login as Candidate or Recruiter, HTTP-only cookies work via Vite dev proxy, and unauthorized role access returns `403`.

---

## M2: Profiles, Job Postings & Resume Parsing
- **Goal:** Enable core candidate/recruiter entities, job publishing, and resume upload with structured extraction.
- **Deliverables:**
  - Candidate profile CRUD & Recruiter/Company profile CRUD.
  - Job posting CRUD, search, and filtering (`OPEN`, `PAUSED`, `CLOSED`).
  - Resume upload (PDF/DOCX) to chosen free storage + text extraction (`pdf-parse` / `mammoth`).
  - `ExtractionProvider` interface + Gemini Free Tier adapter + deterministic fallback parser.
  - Candidate resume review/confirm UI before saving to profile.
- **Dependencies:** M1 + finalized file storage & AI provider choices.
- **Acceptance Criteria:** Candidates can upload a resume, review extracted skills/experience, and save their profile; recruiters can publish and filter jobs; unit/API tests pass.

---

## M3: Semantic & Explainable Candidate-Job Matching
- **Goal:** Implement `pgvector` embeddings and hybrid explainable matching for both recruiters and candidates.
- **Deliverables:**
  - `pgvector` extension enabled and `vector(768)` columns + HNSW index on profiles and jobs.
  - `EmbeddingProvider` & `ExplanationProvider` adapters (Gemini Free Tier + deterministic fallback).
  - Hybrid matching service returning ranked results with score breakdown, matched/missing skills, and evidence snippets.
  - Recruiter "Matched Candidates" view per job and Candidate "Recommended Jobs" view.
- **Dependencies:** M2.
- **Acceptance Criteria:** Semantic search surfaces relevant candidates/jobs even without exact keyword overlap; every match displays explainable evidence; fallback works when AI API is disabled/rate-limited.

---

## M4: Application Pipeline, Audit Trail & Concurrency Safety
- **Goal:** Build the application lifecycle with strict state-machine validation, immutable audit history, and optimistic concurrency control.
- **Deliverables:**
  - `applications` (with `version` column) and `application_status_history` tables.
  - State machine validator enforcing valid transitions per role.
  - Atomic status update endpoints using `version` checks (`409 Conflict` on stale updates).
  - Recruiter pipeline board/list and Candidate application tracker with full audit timeline UI.
  - Automated concurrency tests (simulating simultaneous status updates via Supertest).
- **Dependencies:** M2 (and M3 for applicant ranking integration).
- **Acceptance Criteria:** Concurrent updates to the same application result in one success and one `409 Conflict`; every transition is logged immutably in `application_status_history`.

---

## M5: Real-Time Communication, Interviews/OAs & Reminders
- **Goal:** Add persistent real-time messaging via Socket.IO and interview/OA scheduling with calendar integration.
- **Deliverables:**
  - `conversations`, `messages`, `interviews`, and `notifications` tables.
  - Socket.IO server with short-lived token auth and room authorization.
  - Real-time in-app chat UI with unread indicators.
  - Interview/OA scheduler (meeting/OA links, date/time), in-app reminders, `.ics` file download, and Google Calendar link generator.
- **Dependencies:** M1 (socket token auth) & M4 (applications).
- **Acceptance Criteria:** Messages persist in DB and deliver in real time between online users; candidates can download valid `.ics` files for scheduled interviews.

---

## M6: Secure PDF Offer Letters & Automatic Job Closure
- **Goal:** Implement formal offer issuance, lightweight PDF generation, and atomic offer-acceptance job closure.
- **Deliverables:**
  - `offers` table with verification hash/ID and expiry handling.
  - Lightweight PDF generator (`pdfkit` or `pdf-lib`) producing downloadable offer letters.
  - Offer acceptance/decline endpoints executing an atomic DB transaction (`OFFER_ACCEPTED` + job `CLOSED` + audit logs + notifications).
  - Integration tests verifying race-condition safety (e.g., two candidates attempting to accept offers for the same job simultaneously).
- **Dependencies:** M4 & M5.
- **Acceptance Criteria:** Generated PDFs download cleanly within Render memory limits; accepting an offer atomically closes the job and blocks subsequent applications or competing offer acceptances.

---

## M7: End-to-End Testing, Hardening & Deployment
- **Goal:** Verify the complete platform end-to-end and deploy to Vercel, Render, and Neon at ₹0 cost.
- **Deliverables:**
  - Playwright E2E suite covering core Candidate and Recruiter journeys.
  - Security & rate-limiting audit (CORS, headers, upload validation, PII redaction before AI calls).
  - `vercel.json` (`/api` rewrite proxy) and Render deployment configuration + environment variable documentation.
  - Cold-start UX handling and live smoke test on deployed URLs.
- **Dependencies:** M1–M6.
- **Acceptance Criteria:** All Vitest, Supertest, and Playwright tests pass; live Vercel + Render + Neon deployment operates end-to-end with ₹0 billing.
