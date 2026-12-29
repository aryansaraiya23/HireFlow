# HireFlow — System Architecture

## 1. Architectural Style: Modular Monolith

HireFlow uses a **Modular Monolith** architecture on the backend, paired with a Single-Page Application (SPA) frontend.

**Why Modular Monolith (instead of Microservices):**
- **Zero infrastructure overhead:** Fits cleanly into a single Render Free Web Service (512 MB RAM) without inter-service network latency, message brokers, or distributed tracing costs.
- **ACID Transactions:** Critical invariants—such as accepting an offer and atomically closing the job while writing audit logs—execute in a single PostgreSQL transaction.
- **Clear Domain Boundaries:** Internal modules communicate through well-defined TypeScript service interfaces, keeping the codebase maintainable and testable.

```
┌────────────────────────────────────────────────────────────────────┐
│                        Vercel (Hobby Plan)                         │
│  React + TypeScript + Vite + Tailwind + shadcn/ui                  │
│  - Serves static SPA assets                                        │
│  - Rewrites /api/* ──────────────────────┐                         │
└──────────────────────────────────────────┼─────────────────────────┘
                                           │ HTTPS (Same-Origin Cookies)
                                           ▼
┌────────────────────────────────────────────────────────────────────┐
│                   Render (Free Web Service, 512MB)                 │
│  Node.js + Express + TypeScript (Modular Monolith)                 │
│  ┌──────────┐ ┌──────────┐ ┌──────────────┐ ┌───────────────────┐  │
│  │   Auth   │ │ Profiles │ │ Jobs & Match │ │   Applications    │  │
│  │  Module  │ │ & Resume │ │    Module    │ │  & Audit Module   │  │
│  └──────────┘ └──────────┘ └──────────────┘ └───────────────────┘  │
│  ┌──────────┐ ┌──────────┐ ┌──────────────┐ ┌───────────────────┐  │
│  │Messaging │ │Interview │ │ Offer & PDF  │ │  AI Adapter Layer │  │
│  │(SocketIO)│ │& Reminder│ │  Generator   │ │(Gemini + Fallback)│  │
│  └──────────┘ └──────────┘ └──────────────┘ └───────────────────┘  │
└───────────────┬───────────────────────────────┬────────────────────┘
                │                               │
                ▼                               ▼
┌───────────────────────────────┐ ┌──────────────────────────────────┐
│  PostgreSQL + pgvector        │ │  External Free Object Storage    │
│  (Neon Free Tier recommended) │ │  (e.g., Supabase Storage Free)   │
│  - Relational data & audit    │ │  - Uploaded Resumes (PDF/DOCX)   │
│  - Vector embeddings (768d)   │ │  - Generated Offer Letter PDFs   │
└───────────────────────────────┘ └──────────────────────────────────┘
```

---

## 2. Frontend & Backend Responsibilities

### Frontend (`apps/web` or `client/`)
- **Stack:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, Lucide Icons.
- **Responsibilities:**
  - Client-side routing and role-based UI views (`Candidate` vs. `Recruiter` dashboards).
  - Form validation (aligned with backend Zod schemas) and optimistic/clear loading states (including graceful handling of Render cold starts).
  - Real-time Socket.IO client subscription for chat messages and live notifications.
  - Rendering explainable match cards (score breakdown, matched/missing skills, evidence snippets).
  - Triggering `.ics` downloads and Google Calendar links for scheduled interviews.

### Backend (`apps/api` or `server/`)
- **Stack:** Node.js, Express, TypeScript, Drizzle ORM, Zod, Socket.IO, `pdfkit`/`pdf-lib`.
- **Module Breakdown:**
  - `auth`: Registration, login, session cookies, short-lived Socket.IO token issuance, RBAC middleware.
  - `candidates`: Profile CRUD, resume upload handling, structured extraction orchestration.
  - `recruiters`: Company profile CRUD.
  - `jobs`: Job CRUD, status lifecycle (`DRAFT`, `OPEN`, `PAUSED`, `CLOSED`), search/filtering.
  - `matching`: Hybrid scoring engine (pgvector cosine similarity + structured skill/experience scoring + explainability payload).
  - `applications`: State machine validation, optimistic concurrency locking (`version`), immutable `application_status_history`.
  - `messaging`: Conversation threads, persistent messages, Socket.IO event handlers.
  - `interviews`: Interview/OA scheduling, `.ics` generation, in-app reminders.
  - `offers`: Offer creation, lightweight PDF generation (`pdfkit`/`pdf-lib`), atomic offer acceptance + job closure.
  - `ai`: Provider-agnostic interfaces (`EmbeddingProvider`, `ExtractionProvider`, `ExplanationProvider`).

---

## 3. Database Direction & Vector Search

### Hosting Choice: Neon Free Tier vs. Render PostgreSQL
- **Critical Risk Identified:** Render's free PostgreSQL database **expires and is permanently deleted after 30 days**. For a portfolio project that must remain live and testable, a 30-day wipe is a major operational risk.
- **Recommended Direction:** **Neon Free Tier** (1 GB storage, 100 CU-hours/month, persistent without 30-day deletion, scales to zero after 5 min inactivity, native `pgvector` support with HNSW/IVFFlat indexes).
- **ORM:** **Drizzle ORM** provides type-safe SQL queries, explicit transaction control (`db.transaction`), and lightweight runtime memory usage compared to heavier ORMs.

### Key Schema Concepts
- **Optimistic Concurrency Control:** `applications` table includes an integer `version` column. Updates execute `WHERE id = $1 AND version = $2`, incrementing `version` atomically. Zero rows updated → `409 Conflict`.
- **Audit Trail:** `application_status_history` is append-only (`application_id`, `from_status`, `to_status`, `changed_by`, `reason`, `created_at`).
- **Vector Columns:** `candidate_profiles.embedding` and `jobs.embedding` stored as `vector(768)` (compatible with Gemini Matryoshka 768-dim embeddings, minimizing storage within Neon's 1 GB limit).

---

## 4. Authentication Approach (Solving Cross-Origin Cookies)

Because the frontend is hosted on `*.vercel.app` and the backend on `*.onrender.com`, they are **cross-site** origins. Modern browsers (Safari ITP, Chrome third-party cookie restrictions) frequently block `SameSite=None` cookies.

**Solution:**
1. **Vercel `/api/*` Rewrite Proxy:** During the final deployment milestone (once the actual Render backend service exists), create **`client/vercel.json`** (assuming the Vercel project Root Directory is set to `client`; if deploying from the monorepo root, place it at root `vercel.json` instead) with `/api/:path*` placed **before** the SPA fallback:
   ```json
   {
     "rewrites": [
       {
         "source": "/api/:path*",
         "destination": "<YOUR_RENDER_BACKEND_ORIGIN>/api/:path*"
       },
       {
         "source": "/(.*)",
         "destination": "/index.html"
       }
     ]
   }
   ```
   - Replace `<YOUR_RENDER_BACKEND_ORIGIN>` with the actual Render origin (e.g., `https://your-service.onrender.com`, no trailing slash). Do **not** commit a placeholder `vercel.json` before the Render service exists.
   - Keep `VITE_API_BASE_URL=/api` in Vercel environment variables, and set `CLIENT_ORIGIN` on Render to the exact Vercel production origin (no trailing slash) so CORS and `csrfOriginCheck` allow requests.
   - From the browser's perspective, all REST API calls — including private resume PDF `<iframe>` viewing and downloads — are **same-origin** (`your-app.vercel.app/api/...`).
   - Authentication uses **HTTP-only, Secure, `SameSite=Lax` cookies** containing a signed JWT — immune to XSS and third-party cookie blocking — and keeps Helmet `X-Frame-Options: SAMEORIGIN`, CSP `frame-ancestors 'self'`, and `Cross-Origin-Resource-Policy: same-site` strict.
   - **Proxy / IP rate-limiting note:** HireFlow's existing resume upload rate limiter (`server/src/middleware/rateLimit.ts`) is keyed by authenticated `userId` (after `requireAuth`), so proxied users do **not** share an upload rate-limit bucket. Express `trust proxy` is intentionally left unset (`false`) until deployment; if IP-based rate limiting is introduced later, verify actual Vercel → Render `X-Forwarded-For` hop count before setting an explicit numeric `trust proxy` value (never blindly set `trust proxy = true`).
2. **Socket.IO Authentication:** Vercel rewrites do not support persistent WebSocket upgrades.
   - The frontend calls `POST /api/auth/socket-token` (authenticated via the same-origin HTTP-only cookie) to obtain a **short-lived (e.g., 60s), single-purpose signed token**.
   - The Socket.IO client connects directly to `https://<render-app>.onrender.com` passing `{ auth: { token } }` in the handshake.

---

## 5. Real-Time Communication Architecture

- **Transport:** Socket.IO server attached to the Express HTTP server on Render.
- **Rooms:** Authenticated sockets join `user:<userId>` (for notifications/reminders) and `conversation:<conversationId>` (for active chat threads, verified against participant membership).
- **Persistence First:** Every chat message is persisted to PostgreSQL *before* being emitted to the room, guaranteeing no lost messages if a user is offline or if Render spins down.
- **Cold-Start Resilience:** Socket.IO's automatic reconnection with exponential backoff handles Render's 15-minute inactivity spin-down gracefully.

---

## 6. AI & Explainable Matching Architecture

### Provider-Agnostic Adapter Pattern
All AI capabilities sit behind strict TypeScript interfaces:
- `EmbeddingProvider.embedText(text: string): Promise<number[]>`
- `ExtractionProvider.parseResume(rawText: string): Promise<StructuredResume>`
- `ExplanationProvider.explainMatch(job, candidate, overlap): Promise<string>`

### Provider Evaluation (₹0 Budget)
1. **Primary Candidate — Google Gemini API (Free Tier via Google AI Studio):**
   - `gemini-embedding-001` (supports 768-dim MRL output; ~100 RPM / 1,000 RPD free, $0, no credit card required).
   - `gemini-2.5-flash` / `gemini-2.5-flash-lite` (~10–15 RPM / ~1,500 RPD free).
   - *Trade-off:* Free tier inputs may be used by Google for product improvement; personally identifiable information (email/phone) should be stripped before sending resume text to external LLM APIs.
2. **In-Process Local ML (Rejected for Render Free Tier):**
   - Running ONNX/Transformers.js models inside Node.js on Render's **512 MB RAM** risks Out-Of-Memory (OOM) crashes alongside Express, Socket.IO, and PDF generation.
3. **Mandatory Deterministic Fallback:**
   - If the AI API key is absent, rate-limited (`429`), or unavailable, the system automatically falls back to:
     - **Resume Extraction:** Section/regex + skill-dictionary parser.
     - **Matching:** Weighted Jaccard/TF-IDF skill & experience overlap.
     - **Explanation:** Template-based evidence summary from matched skills and experience years.

### Hybrid Explainable Scoring
Final match score combines:
- **Semantic Similarity (pgvector cosine distance)** — captures role/domain relevance beyond exact keywords.
- **Structured Skill & Experience Match** — deterministic overlap of required/preferred skills and experience range.
- **Evidence Payload** — returns `{ totalScore, semanticScore, skillScore, matchedSkills, missingSkills, evidenceSnippets, rationale }`.

---

## 7. Deployment Architecture & Free-Tier Mitigations

| Component | Target | Free-Tier Limitation | Mitigation |
| :--- | :--- | :--- | :--- |
| **Frontend** | Vercel Hobby | Non-commercial use only; 100 GB bandwidth/mo | Portfolio use complies with terms; static bundle caching. |
| **Backend** | Render Free | 512 MB RAM; 15-min idle spin-down; ephemeral disk | Lightweight libs (`pdfkit`, no Chromium); cold-start UI banner; external file storage. |
| **Database** | Neon Free | 1 GB storage; 5-min compute scale-to-zero; 100 CU-hrs/mo | 768-dim vectors; connection pooling (`pg` pool limits); indexed queries. |
| **File Storage** | External (TBD) | Render disk wiped on restart | Store resumes & offer PDFs in free object storage (e.g., Supabase Storage 1 GB free) — *pending user approval*. |

---

## 8. Security & Scalability Considerations

- **Security:**
  - `helmet` security headers, strict CORS (allowing only the Vercel origin), rate limiting (`express-rate-limit`) on auth and AI endpoints.
  - File upload validation: MIME type + magic-byte check, max file size (e.g., 5 MB), sanitized filenames.
  - Strict authorization checks on every endpoint (recruiters can only manage their own company's jobs/applications; candidates can only view/modify their own profile/offers).
  - Offer PDFs include a unique verification UUID/hash stored in the database for authenticity.
- **Scalability:**
  - The modular monolith can later extract `matching` or `ai` into a background worker if traffic grows, without changing the database schema or frontend contracts.
  - `pgvector` HNSW index keeps similarity queries fast even as job/candidate counts grow.
