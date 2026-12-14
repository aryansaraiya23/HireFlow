# HireFlow — Requirements Specification

## 1. Project Scope & Objectives

HireFlow is a full-stack recruitment platform built to demonstrate production-grade software engineering practices—including clean modular architecture, concurrency control, auditability, explainable AI matching, and real-time communication—within a strict **₹0 operational budget**.

---

## 2. User Roles

1. **Candidate:** Job seeker creating a profile, uploading resumes, applying to jobs, communicating with recruiters, attending interviews/OAs, and responding to offers.
2. **Recruiter:** Hiring representative managing a company profile, publishing jobs, discovering and matching candidates, managing application pipelines, scheduling interviews/OAs, and issuing offers.

*(Role-based access control ensures strict separation of capabilities; a single account is bound to one primary role at registration.)*

---

## 3. Functional Requirements

### 3.1 Authentication & Account Management
- **FR-1:** Users can register and log in as either a `CANDIDATE` or `RECRUITER`.
- **FR-2:** Sessions are managed via secure, HTTP-only cookies with CSRF protection and role-based route guards.
- **FR-3:** Users can log out, invalidating their active session/refresh token.

### 3.2 Candidate Profile & Resume Parsing
- **FR-4:** Candidates can create, view, and edit their profile (headline, summary, skills, work experience, education, location, availability).
- **FR-5:** Candidates can upload a resume (PDF or DOCX, size-limited e.g. ≤ 5 MB).
- **FR-6:** The system extracts text from the uploaded resume and parses structured fields (skills, experience, education, summary) via the AI Extraction Adapter (with deterministic fallback), allowing the candidate to review and confirm before saving.
- **FR-7:** Updating a candidate's profile or confirmed resume triggers asynchronous re-computation of their semantic profile embedding.

### 3.3 Recruiter & Company Profile
- **FR-8:** Recruiters can create and update their company profile (company name, description, website, industry, location).

### 3.4 Job Management & Discovery
- **FR-9:** Recruiters can create, edit, publish, pause, and close job postings (title, description, required/preferred skills, experience level, location/remote type, salary range).
- **FR-10:** Publishing or updating a job triggers computation of its semantic job embedding.
- **FR-11:** Candidates can search and filter open jobs by keyword, skills, location, remote status, and experience level.

### 3.5 Semantic & Explainable Candidate-Job Matching
- **FR-12:** Recruiters can view ranked candidate recommendations for a specific job (both applicants and opted-in/discoverable candidates).
- **FR-13:** Candidates can view recommended jobs ranked by relevance to their profile.
- **FR-14:** Every match result must include **explainable evidence**:
  - Overall match score (hybrid of semantic similarity + structured skill/experience overlap).
  - Matched vs. missing required skills.
  - Specific profile/resume evidence snippets supporting the match.
  - AI-generated or rule-based concise rationale (never an opaque black-box number).

### 3.6 Application Workflow & Concurrency Safety
- **FR-15:** Candidates can apply to an `OPEN` job once (duplicate applications to the same job are prevented).
- **FR-16:** Valid application statuses follow a defined state machine (e.g., `APPLIED` → `SHORTLISTED` → `OA_SENT` → `INTERVIEW_SCHEDULED` → `OFFER_EXTENDED` → `OFFER_ACCEPTED` / `OFFER_DECLINED` / `REJECTED` / `WITHDRAWN`).
- **FR-17:** Every status change is recorded in an immutable **Application Status History / Audit Trail** (`fromStatus`, `toStatus`, `changedBy`, `reason`, `timestamp`).
- **FR-18:** Application status updates must be **concurrency-safe** using optimistic locking (`version` column) and database transactions so simultaneous updates cannot silently overwrite each other or produce invalid state transitions.

### 3.7 Real-Time Communication
- **FR-19:** Candidates and recruiters connected through an application (or recruiter-initiated outreach) can exchange real-time messages in-app.
- **FR-20:** Messages are persisted in PostgreSQL, support unread counts, and deliver live updates via Socket.IO when both parties are online.

### 3.8 Interviews, OAs & Reminders
- **FR-21:** Recruiters can attach Online Assessment (OA) links or schedule interviews (title, date/time, duration, meeting/OA URL, notes) on an application.
- **FR-22:** Candidates receive in-app notifications and upcoming interview/OA reminders.
- **FR-23:** Candidates can export scheduled interviews to their calendar via standard `.ics` file download and Google Calendar quick-add links.

### 3.9 Offer Letters & Automatic Job Closure
- **FR-24:** Recruiters can issue a formal offer (compensation, start date, expiry date, terms) for an application in `INTERVIEW_SCHEDULED` or `SHORTLISTED` state.
- **FR-25:** The system generates a secure, tamper-evident **PDF offer letter** containing offer details, verification ID, and company/candidate metadata.
- **FR-26:** Candidates can view, download, accept, or decline the offer.
- **FR-27:** When a candidate accepts an offer, a single atomic database transaction must:
  1. Transition the application to `OFFER_ACCEPTED`.
  2. Transition the job to `CLOSED` (preventing new applications).
  3. Record both audit entries and notify the recruiter.
  *(Concurrency guard: if the job is already closed or the offer is expired/revoked, acceptance fails cleanly with a conflict error.)*

---

## 4. Non-Functional Requirements

- **NFR-1 (Zero Budget):** Total recurring infrastructure and API cost must remain **₹0**. No paid tiers, paid domains, or billing-dependent APIs.
- **NFR-2 (Performance & Memory):** Backend must run comfortably within Render Free Tier's **512 MB RAM** limit. No heavy in-process ML models or headless Chromium instances.
- **NFR-3 (Security):** Passwords hashed with `argon2` or `bcrypt`; HTTP-only cookies; strict input validation (Zod); parameterized queries via Drizzle ORM; authorized access checks on all resources (preventing IDOR).
- **NFR-4 (Reliability & Graceful Degradation):** If the external AI provider is rate-limited or unavailable, core CRUD, applications, messaging, and keyword/skill-overlap matching must continue functioning via deterministic fallbacks.
- **NFR-5 (Testability):** Core business logic (state machine, concurrency locking, matching scoring, offer acceptance transaction) must be covered by automated unit and integration tests (Vitest + Supertest), with critical user flows covered by Playwright E2E tests.
- **NFR-6 (Maintainability):** Modular monolith codebase with clear domain boundaries and a swappable AI provider interface.

---

## 5. Candidate & Recruiter Workflows

### Candidate Core Flow
`Register/Login` → `Upload Resume` → `Review Extracted Profile` → `Discover / View Matched Jobs` → `Apply` → `Chat with Recruiter` → `Complete OA / Interview (with .ics reminder)` → `Receive & Accept Offer PDF`

### Recruiter Core Flow
`Register/Login` → `Setup Company Profile` → `Publish Job` → `View Ranked & Explained Candidate Matches` → `Shortlist & Message Candidate` → `Send OA / Schedule Interview` → `Issue PDF Offer` → `Job Auto-Closes on Acceptance`

---

## 6. Strict Project Constraints & Free-Tier Realities

| Constraint | Impact & Design Implication |
| :--- | :--- |
| **₹0 Total Budget** | Cannot use paid OpenAI/Anthropic APIs, paid vector DBs (Pinecone paid), paid email relays, or custom domains. |
| **Render Free Web Service** | 512 MB RAM, ~0.1 shared CPU, **spins down after 15 min inactivity** (30–50s cold start). Ephemeral local filesystem (files lost on restart/deploy). |
| **Render Free Postgres** | **Expires and is permanently deleted after 30 days.** Unsuitable for persistent portfolio demos without manual backup/restore. |
| **Vercel Hobby Plan** | Free for non-commercial/portfolio use; 100 GB bandwidth/mo; 120s request timeout; **no persistent WebSocket hosting**. |
| **Cross-Origin Cookies** | `*.vercel.app` and `*.onrender.com` are different sites; direct cross-origin cookies risk browser blocking unless proxied via Vercel `/api` rewrites. |
| **AI Free Quotas** | Personal AI subscriptions (e.g., Gemini Advanced / ChatGPT Plus) do **not** include free API credits. Free API tiers have strict RPM/RPD limits and may use inputs for product improvement. |
