# HireFlow — Project Status

**Current Milestone:** M1 — Frontend and Backend Foundation  
**Status:** M1 Complete & Verified (Stopped before M2)  
**Last Updated:** 2026-12-14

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
1. **Database Provider:** Confirm using **Neon Free Tier** (persistent PostgreSQL + `pgvector`, 1 GB limit, no credit card) instead of Render's free PostgreSQL (which deletes data after 30 days).
2. **File Storage (Resumes & Offer PDFs):** Choose between:
   - **Supabase Storage Free Tier** (1 GB free, no credit card required), OR
   - **Cloudinary Free Tier** (raw/PDF storage, no credit card required), OR
   - **PostgreSQL `bytea`** inside Neon (simplest setup, zero extra service, but shares Neon's 1 GB storage cap).
3. **Primary AI Provider:** Confirm whether you have/can create a **Google AI Studio (Gemini API) Free Tier** key in your region without billing enabled, or prefer another free-tier API (e.g., **Groq** / **Hugging Face Inference API**).
4. **Email Notifications:** Confirm whether **in-app notifications + `.ics` / Google Calendar links** are sufficient for ₹0, or if you also want a free-tier email adapter (e.g., **Brevo** 300/day free or **Resend** sandbox) — noting that custom sender domains are paid.
5. **Repository Layout & Package Manager:** Resolved for M1 as `client/` + `server/` using **npm workspaces** (`npm.cmd` in restricted Windows PowerShell environments).
  