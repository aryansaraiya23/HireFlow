# HireFlow — Project Status

**Current Milestone:** M9 — Application Pipeline & Audit Trail  
**Status:** M9 Complete & Verified (Phases 1–4)  
**Last Updated:** 2026-12-19

---

## Completed Work (M0)
- Evaluated functional, non-functional, and strict ₹0 budget constraints.
- Audited free-tier platform limitations for Vercel, Render, PostgreSQL/pgvector, and AI APIs.
- Created core foundation documentation:
  - [`README.md`](README.md)
  - [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md)
  - [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
  - [`docs/MILESTONES.md`](docs/MILESTONES.md)
  - [`PROJECT_STATUS.md`](PROJECT_STATUS.md)

## Completed Work (M9 — Application Pipeline & Audit Trail)
- **Phase 1 (Schema & Migration):** Extended `application_status` enum (`applied`, `shortlisted`, `interviewing`, `offered`, `rejected`, `withdrawn`) and created `application_status_history` (`application_id` `ON DELETE CASCADE`, nullable `previous_status`, `new_status`, `changed_by_user_id` `ON DELETE SET NULL`, `note`, `created_at`, index on `(application_id, created_at)`) via Migration `0010_common_sugar_man.sql` (including idempotent backfill of initial `applied` entries).
- **Phase 2 (Backend Pipeline & Audit APIs):** Updated `POST /api/applications` to record the initial `applied` audit entry atomically; added `version` to `GET /api/applications/me` and `GET /api/jobs/:jobId/applications`; implemented `PATCH /api/applications/:applicationId/status` (active company recruiter check, state machine `applied -> shortlisted -> interviewing -> offered` + `rejected`, `SELECT ... FOR UPDATE` + `expectedVersion` optimistic locking returning `409 VERSION_CONFLICT`, audit insert, and post-commit `application_update` notification + Socket.IO `notification:new`), `PATCH /api/applications/:applicationId/withdraw` (candidate withdrawal from `applied | shortlisted | interviewing` with `FOR UPDATE` + `expectedVersion`), and `GET /api/applications/:applicationId/history` (owner candidate or active company recruiter).
- **Phase 3 (Frontend Pipeline & Tracking UI):** Updated `client/src/lib/api.ts` with `ApplicationStatus` types, `version` fields, and `updateApplicationStatus`, `withdrawApplication`, and `fetchApplicationHistory` helpers; created shared `ApplicationStatusBadge` and `ApplicationHistoryPanel` (`client/src/components/applications/ApplicationStatusUI.tsx`); updated `JobApplicantsPage.tsx` with valid-next-transition controls, optional decision notes, `409 VERSION_CONFLICT` auto-refresh, and timeline view; updated `CandidateApplicationsPage.tsx` with status badges, confirmation-gated withdrawal for `applied | shortlisted | interviewing`, `409 VERSION_CONFLICT` auto-refresh, and timeline view; updated `NotificationBell.tsx` for `application_update` icons.
- **Phase 4 (Integration Verification):** Verified end-to-end M9 pipeline progression (`applied -> shortlisted -> interviewing -> offered`), rejection terminal behavior, candidate withdrawal (confirming zero recruiter-side notifications are triggered), failed-transaction rollback safety (zero audit entries or notifications on `409 VERSION_CONFLICT` / `409 INVALID_STATUS_TRANSITION`), post-commit Socket.IO `notification:new` delivery, persisted `application_update` notification retrieval + mark-as-read + `/candidate/applications` navigation target, and intact M8 messaging & notification behavior. Remaining manual check: visual browser walkthrough of two live browser sessions for real-time toast/bell UI interactions.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and **43/43** Vitest + Supertest + Socket.IO integration tests across **8 test files** (including `tests/m9_pipeline_audit.test.ts` 3/3).

## Completed Work (M8 — Messaging & Notifications)
- **Phase 1 (Schema & Migration):** Added `conversations`, `conversation_participants`, `messages`, and `notifications` tables with `conversation_type` (`candidate_recruiter | recruiter_internal`) and `notification_type` (`new_message`) enums, unique indexes, and cascading foreign keys via Migration `0008_heavy_sugar_man.sql`. Added `conversation_applications` join table and replaced dual partial unique indexes with `conversations_type_pair_uidx` (`(type, participant_pair_key)`) via safe Migration `0009_military_vargas.sql` (backfilling existing links and merging any duplicate pairs while preserving messages, read timestamps, and notifications).
- **Phase 2 (REST APIs):** Implemented `POST /api/auth/socket-token` (60s `purpose: 'socket'` JWT), `/api/conversations/*` (`GET /`, idempotent `POST /` supporting multiple linked applications per conversation pair, `GET /company-colleagues`, `GET /:conversationId/messages`, `POST /:conversationId/messages`, `PATCH /:conversationId/read`), `/api/notifications/*` (`GET /`, `PATCH /:notificationId/read`, `PATCH /read-all`), and exposed active recruiter `userId` in `GET /api/companies/:companyIdOrSlug` without private contact info. Updated `GET /api/conversations` so recruiters viewing `candidate_recruiter` threads see candidate identity/location and linked job/application context instead of their own company name, while preserving company context for candidates and `recruiter_internal` threads.
- **Phase 3 (Socket.IO Server):** Installed `socket.io` on the server attached to `http.Server` in `server/src/index.ts` (preserving `createApp()` for Supertest), authenticated handshakes against `verifySocketToken` + PostgreSQL user/token-version checks, enforced room authorization on `conversation:join` / `conversation:leave`, integrated post-commit `message:new`, `notification:new`, and `conversation:read` broadcasts, and added immediate socket disconnection and conversation room eviction on account deletion, company deletion, and company member removal.
- **Phase 4 (Frontend UI & Real-Time Client):** Installed `socket.io-client` in `client/`, added `/socket.io` WebSocket proxy in `client/vite.config.ts`, implemented `SocketProvider` (`client/src/context/SocketContext.tsx`), `NotificationBell` (`client/src/components/NotificationBell.tsx`), `Navbar` unread badges, responsive `/messages` page (`client/src/pages/messages/MessagesPage.tsx`) with pagination, scroll-position preservation, multi-application badges, and role-appropriate recruiter/candidate context, plus messaging entry points on `CompanyDetailPage`, `CandidateApplicationsPage`, `JobApplicantsPage`, and `RecruiterCompanyPage`.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and **40/40** Vitest + Supertest + Socket.IO integration tests across **7 test files** (`auth.test.ts` 11/11, `profiles.test.ts` 6/6, `companies.test.ts` 4/4, `jobs_applications.test.ts` 6/6, `m7_directory_deletion_vacancies.test.ts` 4/4, `m8_messaging_rest.test.ts` 5/5, `m8_socket.test.ts` 4/4).

## Completed Work (M7)
- Added `users.token_version`, `users.deleted_at`, `companies.is_verified`, and `jobs.total_vacancies` (`CHECK >= 1`, backfilled to `1`) via Migration `0006_previous_miek.sql`, and refined `job_status` (`draft | open | closed`) and `applications.candidate_user_id` (`ON DELETE CASCADE`) via Migration `0007_grey_squadron_supreme.sql` (both inspected before applying to Neon).
- Updated `verifyAccessToken` and `requireAuth` to verify `deletedAt === null` and `tokenVersion` against PostgreSQL on every authenticated request, immediately invalidating old JWTs upon account deletion.
- Implemented transactional account deletion (`GET /api/auth/account/deletion-status`, `DELETE /api/auth/account`) enforcing password + `'DELETE'` confirmation: candidate deletion permanently deletes the candidate's profile, personal info, and applications while preserving jobs and other candidates' applications; recruiter deletion enforces last-admin transfer (or closes open jobs if sole active member) while preserving jobs and candidate applications.
- Implemented authenticated Company Directory (`GET /api/companies`, `GET /api/companies/:companyIdOrSlug`) exposing only public company info, `open` jobs, and `active` recruiters (never emails, phones, or pending/rejected memberships).
- Implemented race-safe `DELETE /api/jobs/:jobId` (`SELECT ... FOR UPDATE`, allowing permanent deletion of `draft`, `open`, or `closed` jobs with `0` applications and returning `409 JOB_HAS_APPLICATIONS` otherwise), plus `totalVacancies` validation/UI across `RecruiterJobsPage`, `JobsBoardPage`, `JobDetailPage`, `CompaniesDirectoryPage`, `CompanyDetailPage`, and `DeleteAccountModal`.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and 31/31 Vitest + Supertest integration tests across 5 test files (`auth.test.ts`, `profiles.test.ts`, `companies.test.ts`, `jobs_applications.test.ts`, `m7_directory_deletion_vacancies.test.ts`).

## Completed Work (M6)
- Added `jobs` (`draft | open | closed`, nullable `created_by_user_id` with `ON DELETE SET NULL`, `ON DELETE RESTRICT` on `company_id`, PostgreSQL `CHECK` constraints for salary & experience bounds) and `applications` (`applied`, `ON DELETE RESTRICT`, unique `(job_id, candidate_user_id)` index) via Migration `0005_strong_silver_surfer.sql` (inspected before applying to Neon).
- Implemented `/api/jobs/*` (`company/me`, `POST /`, `PUT /:jobId`, `PATCH /:jobId/publish`, `PATCH /:jobId/close`, `GET /:jobId/applications`, `GET /` parameterized search with pagination `default 20 / max 50`, `GET /:jobId`) enforcing active company membership and company ownership.
- Implemented `/api/applications/*` (`POST /` with candidate profile completeness check, `SELECT ... FOR UPDATE` job lock, and `409` duplicate protection; `GET /me` scoped to authenticated candidate).
- Implemented frontend pages: `JobsBoardPage` (`/jobs`), `JobDetailPage` (`/jobs/:jobId`), `CandidateApplicationsPage` (`/candidate/applications`), `RecruiterJobsPage` (`/recruiter/jobs`), and `JobApplicantsPage` (`/recruiter/jobs/:jobId/applicants`), plus updated `Navbar` and dashboards.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and 27/27 Vitest + Supertest integration tests (`auth.test.ts` 11/11, `profiles.test.ts` 6/6, `companies.test.ts` 4/4, `jobs_applications.test.ts` 6/6).

## Completed Work (M5 — Company-Centric Revision)
- Added `companies` (unique `normalized_name` and `slug`) and `company_members` (including partial unique index `company_members_one_active_or_pending_per_user_idx` enforcing at most one `active` or `pending` membership per recruiter) via safe additive Migration `0003_massive_invisible_woman.sql`.
- Backfilled existing `Jane Street` company data and assigned `aryan@janestreet.com` as `active` `admin`, verified all record counts (`users: 3`, `candidate_profiles: 1`, `recruiter_profiles: 1`, `companies: 1`, `company_members: 1`), and then dropped redundant company columns from `recruiter_profiles` via Migration `0004_worried_thanos.sql`.
- Implemented `/api/companies/*` (`search`, `me`, atomic `POST /`, `join`, admin `PUT /:companyId`, `GET /:companyId/members`, concurrency-safe `PATCH /:companyId/members/:memberId`) with strict backend authorization blocking `pending`/`rejected` members from protected company resources.
- Updated `RecruiterProfilePage` to personal fields only, added `RecruiterCompanyPage` (`/recruiter/company`) with create/join onboarding, pending/rejected states, and admin management, and updated `RecruiterDashboardPage` & `Navbar`.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and 21/21 Vitest + Supertest integration tests (`auth.test.ts` 11/11, `profiles.test.ts` 6/6, `companies.test.ts` 4/4 including Jane Street preservation and concurrency tests).

## Completed Work (M5 — Initial)
- Added `candidate_profiles` and `recruiter_profiles` tables in `server/src/db/schema.ts` with 1:1 `user_id` foreign keys (`ON DELETE CASCADE`, unique constraint) and no duplication of `users.full_name` or `users.email`.
- Generated and applied Drizzle migration `server/drizzle/0002_safe_iron_monger.sql` to Neon PostgreSQL (`npm.cmd run db:migrate`).
- Implemented role-protected, ownership-enforced profile endpoints in `server/src/routes/profiles.routes.ts` (`GET/POST/PUT /api/profiles/candidate/me`, `GET/POST/PUT /api/profiles/recruiter/me`, plus `:userId` ownership guard returning `403 FORBIDDEN`).
- Implemented responsive `CandidateProfilePage` (`/candidate/profile`) and `RecruiterProfilePage` (`/recruiter/profile`) with structured view mode, create/edit forms, dynamic education/experience entries, validation, loading/success/error states, and automatic profile-completion redirects from both dashboards.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, and 17/17 Vitest + Supertest integration tests (`server/tests/auth.test.ts` + `server/tests/profiles.test.ts`).

## Completed Work (M4)
- Added `users` table and `user_role` enum (`candidate`, `recruiter`) in `server/src/db/schema.ts`, generated `server/drizzle/0001_dark_swarm.sql`, and applied migration to Neon (`npm.cmd run db:migrate`).
- Implemented Argon2id password hashing, server-enforced role registration (`/api/auth/candidate/register`, `/api/auth/recruiter/register`), login (`/api/auth/login`), logout (`/api/auth/logout`), session restoration (`/api/auth/me`), and RBAC check endpoints (`/api/auth/candidate/check`, `/api/auth/recruiter/check`).
- Added HTTP-only `SameSite=Lax` JWT cookie utilities (`server/src/utils/jwt.ts`), `requireAuth` & `requireRole` middleware (`server/src/middleware/auth.ts`), CSRF origin verification (`server/src/middleware/csrf.ts`), and strict `JWT_SECRET` startup validation (`server/src/config/env.ts`, `server/src/index.ts`).
- Connected React `AuthProvider` (`client/src/context/AuthContext.tsx`), `ProtectedRoute` / `PublicOnlyRoute`, `LoginForm`, `SignupForm`, `Navbar`, and minimal role dashboard shells (`CandidateDashboardPage`, `RecruiterDashboardPage`).
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, safe startup failure when `JWT_SECRET` is missing, and 11/11 Vitest + Supertest integration tests (`server/tests/auth.test.ts`).

## Completed Work (M3)
- Installed `drizzle-orm` and `pg` (plus `@types/pg` and `drizzle-kit` devDependencies) in `server/`.
- Updated `server/.env.example` and `server/src/config/env.ts` to support `DATABASE_URL` loaded from `server/.env` regardless of working directory.
- Created centralized database module (`server/src/db/index.ts`) with bounded connection pool, `getDb()`, `checkDatabaseHealth()`, and `closeDatabase()` wired into graceful shutdown (`server/src/index.ts`).
- Created `server/drizzle.config.ts` and minimal non-speculative `system_metadata` table in `server/src/db/schema.ts`, and generated initial migration `server/drizzle/0000_parallel_ben_urich.sql`.
- Extended `GET /api/health` with `database` status and added `GET /api/health/db` returning `200` (connected) or `503` (unconfigured/unavailable).
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd run db:generate`, Vite `/api/health` proxy, and graceful `503` responses for missing and unreachable `DATABASE_URL`.
- Added centralized DNS resolver configuration (`server/src/config/dns.ts`) using `dns.setServers(['8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1'])` and `createDnsAwareSocket()` for `pg.Pool` so Neon hostnames resolve cleanly even when local OS DNS refuses `*.aws.neon.tech`, while preserving `DATABASE_URL` and TLS SSL verification.
- Verified live Neon migration (`npm.cmd run db:migrate`), Drizzle ORM query on `system_metadata`, `GET /api/health` (`200`, `status: "ok"`, `database.status: "connected"`), `GET /api/health/db` (`200`), and Vite-proxied `http://localhost:5173/api/health` (`200`).

## Completed Work (M2)
- Built reusable authentication UI primitives in `client/src/components/auth/` (`AuthLayout`, `FormField`, `PasswordInput`, `LoginForm`, `SignupForm`) and validation helpers in `client/src/lib/validation.ts`.
- Implemented responsive pages for role selection (`/auth`), Candidate login/signup (`/candidate/login`, `/candidate/signup`), Recruiter login/signup (`/recruiter/login`, `/recruiter/signup`), and Forgot Password placeholder (`/forgot-password`).
- Added role switcher tabs, password visibility toggles, role-specific signup fields, client-side validation & error states, and navigation links in `Navbar` and `LandingPage`.
- Verified `npm.cmd run typecheck`, `npm.cmd run build`, validation helper logic, all auth routes returning `200`, and intact M1 `/api/health` proxy communication.

## Completed Work (M1)
- Configured npm workspaces (`client`, `server`), root scripts (`dev`, `build`, `typecheck`, `start`), `.gitignore`, and `.env.example` files.
- Implemented Express + TypeScript backend in `server/` with separated app setup (`server/src/app.ts`) and server startup (`server/src/index.ts`), `helmet`, `cors`, centralized error handling, and `GET /api/health`.
- Implemented React + TypeScript + Vite + Tailwind CSS + React Router + Lucide React frontend in `client/` with a responsive HireFlow landing page, reusable components, Vite `/api` dev proxy, and a centralized API client (`client/src/lib/api.ts`) displaying live `/api/health` status.
- Verified `npm.cmd install`, `npm.cmd run typecheck`, `npm.cmd run build`, and live `/api/health` communication (both direct `localhost:5000/api/health` and Vite-proxied `localhost:5173/api/health` returned HTTP `200`).

## Pending Work
- User approval on unresolved architecture/service decisions below before database, auth, and storage integration.
- **M2+:** Database (Neon + Drizzle), HTTP-only cookie auth, profiles/resume parsing, matching, applications, messaging, offers, and deployment.

---

## Important Technical Decisions Made
1. **Modular Monolith over Microservices:** Keeps deployment within a single Render Free Web Service (512 MB RAM) and enables single-transaction ACID guarantees for offer acceptance + job closure.
2. **Vercel `/api/*` Rewrite Proxy + Short-Lived WS Token:** Solves cross-origin HTTP-only cookie blocking between `*.vercel.app` and `*.onrender.com` without losing Socket.IO WebSocket connectivity.
3. **Provider-Agnostic AI Adapter + Deterministic Fallback:** Decouples matching and resume parsing from any single AI vendor and prevents outages if free-tier API quotas are exhausted.
4. **Lightweight Node PDF Generation (`pdfkit`/`pdf-lib`):** Avoids Puppeteer/Chromium, which would exceed Render's 512 MB RAM limit.
5. **768-Dimension Vectors:** Balances semantic search accuracy with Neon's 1 GB free storage cap.

---

## Known Risks & Mitigations
| Risk | Severity | Mitigation |
| :--- | :--- | :--- |
| **Render Free Postgres 30-day expiry** | High | Use **Neon Free Tier** (persistent, `pgvector` supported) instead of Render's native free Postgres. |
| **Render Free Web Service 15-min spin-down** | Medium | Display friendly "Waking up server..." state on cold-start requests; Socket.IO auto-reconnects. |
| **Render 512 MB RAM OOM** | High | Avoid in-process ML models and headless browsers; use streaming file uploads and bounded DB pools. |
| **Ephemeral Render Disk** | High | Do not store resumes or PDFs on local disk; use free external object storage. |
| **Free AI API Rate Limits & Data Privacy** | Medium | Rate-limit AI endpoints, strip PII (email/phone) before LLM calls, and maintain deterministic fallback. |

---

## Unresolved Decisions Requiring User Approval
1. **Database Provider:** Approved **Neon Free Tier** (integrated via `pg` + Drizzle ORM in M3).
2. **File Storage (Resumes & Offer PDFs):** Choose between:
   - **Supabase Storage Free Tier** (1 GB free, no credit card required), OR
   - **Cloudinary Free Tier** (raw/PDF storage, no credit card required), OR
   - **PostgreSQL `bytea`** inside Neon (simplest setup, zero extra service, but shares Neon's 1 GB storage cap).
3. **Primary AI Provider:** Confirm whether you have/can create a **Google AI Studio (Gemini API) Free Tier** key in your region without billing enabled, or prefer another free-tier API (e.g., **Groq** / **Hugging Face Inference API**).
4. **Email Notifications:** Confirm whether **in-app notifications + `.ics` / Google Calendar links** are sufficient for ₹0, or if you also want a free-tier email adapter (e.g., **Brevo** 300/day free or **Resend** sandbox) — noting that custom sender domains are paid.
5. **Repository Layout & Package Manager:** Resolved for M1 as `client/` + `server/` using **npm workspaces** (`npm.cmd` in restricted Windows PowerShell environments).
  