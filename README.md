# ReleaseCheck — Release Checklist Tool

A full-stack **Release Checklist Tool** built with **React + TypeScript (Vite)**, **GraphQL Yoga**, **PostgreSQL**, and **Docker**.

---

## 1. Design Decisions

1. **Single-Repository Full-Stack TypeScript**
   - `frontend/`: React SPA (deployable to **Vercel**).
   - `backend/`: GraphQL Yoga + Express API (deployable to **Render** via `backend/Dockerfile` + `render.yaml`).
   - `stress-test/`: `autocannon` load-testing suite with mutually exclusive HTTP/transport/GraphQL failure accounting.
2. **8 Fixed Release Steps without a Separate `steps` Table**
   - The 8 standard release steps (`code_freeze`, `tests_passing`, `build_tagged`, `security_scan`, `staging_deployed`, `qa_verified`, `prod_deployed`, `release_announced`) are defined in `backend/src/steps.ts` and exposed via `Query.steps`.
   - Each release stores completed step IDs in a PostgreSQL `TEXT[]` column (`completed_steps`).
3. **Auto-Computed Status (`planned` | `ongoing` | `done`)**
   - `0` steps completed → `planned`
   - `1–7` steps completed → `ongoing`
   - `8` steps completed → `done`
4. **Atomic PostgreSQL Updates**
   - `toggleReleaseStep` uses a single atomic `UPDATE ... SET completed_steps = ...` statement (`array_append` / `array_remove`), preventing lost updates under concurrent requests.
   - `updateRelease` constructs a single atomic `UPDATE` for only the fields explicitly supplied, preserving untouched columns during concurrent partial updates.
5. **Single-Workspace Write Protection (No Multi-User Management)**
   - In production (`NODE_ENV=production` or `REQUIRE_WRITE_KEY=true`), the backend **fails closed** at startup if `API_WRITE_KEY` is missing.
   - All mutations (`createRelease`, `updateRelease`, `toggleReleaseStep`, `deleteRelease`) require `x-api-key` (or `Authorization: Bearer <key>`) matching `API_WRITE_KEY`.
   - No secret is bundled in the frontend (`VITE_*`). Instead, the SPA prompts for the workspace passphrase and keeps it **only in React memory** (refreshing the page clears it and requires re-entry), fitting the single-user / no-user-management requirement. Deployments must use **HTTPS** (provided by Vercel and Render).
   - `express-rate-limit` is enabled on `/graphql` in both `baseline` and `optimized` modes with `app.set('trust proxy', 1)` for Render.
6. **Cache Versioning & Single-Instance Scope**
   - `PERF_MODE=optimized` uses an in-memory `TtlCache` with a monotonic `version` counter (`setIfVersion`) so an in-flight read cannot write stale data after a concurrent mutation invalidates or clears the cache.
   - **Single-instance limitation**: In-memory caching assumes a single backend instance (e.g., Render single instance). Multi-instance deployments would require a shared store such as Redis.

---

## 2. Database Schema (PostgreSQL)

```sql
CREATE TABLE IF NOT EXISTS releases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  release_date TIMESTAMPTZ NOT NULL,
  additional_info TEXT,
  completed_steps TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Created in PERF_MODE=optimized (isolated benchmark DB; never dropped on startup)
CREATE INDEX IF NOT EXISTS idx_releases_release_date
ON releases (release_date DESC, created_at DESC);
```

---

## 3. GraphQL API Endpoints

- **GraphQL Endpoint**: `POST /graphql` (GraphiQL at `GET /graphql`)
- **Health Check**: `GET /health` → `{ "status": "ok", "perfMode": "optimized" }`

### Operations
- **Queries** (public read):
  - `steps: [StepDefinition!]!`
  - `releases: [Release!]!`
  - `release(id: ID!): Release`
- **Mutations** (protected by `x-api-key` when `API_WRITE_KEY` is configured):
  - `createRelease(input: CreateReleaseInput!): Release!`
  - `updateRelease(id: ID!, input: UpdateReleaseInput!): Release!`
  - `toggleReleaseStep(id: ID!, stepId: ID!, completed: Boolean!): Release!`
  - `deleteRelease(id: ID!): Boolean!`

---

## 4. Running Locally

### Docker (PostgreSQL + Backend)
```bash
API_WRITE_KEY=dev-releasecheck-key docker compose up --build
```
- Backend GraphQL API: `http://localhost:4000/graphql`
- PostgreSQL: `localhost:5432` (`postgres` / `postgres`, DB `releasecheck`)

Then run the frontend SPA:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. When saving or deleting a release, enter `dev-releasecheck-key` in the passphrase prompt.

---

## 5. Automated Tests

```bash
# Backend unit, auth, rate-limit, and cache-race tests
cd backend && npm test

# Backend real PostgreSQL integration & concurrency tests
cd backend && TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/releasecheck_test" npm test

# Frontend component & passphrase tests
cd frontend && npm test

# Stress-test accounting tests
cd stress-test && npm test
```

---

## 6. Deploying Online (Vercel + Render + Neon/Supabase)

1. **PostgreSQL (Neon or Supabase)**: Create a PostgreSQL database and copy `DATABASE_URL`.
2. **Backend (Render)**: Connect this repo (uses `render.yaml`), and set `DATABASE_URL`, `API_WRITE_KEY`, `CORS_ORIGIN` (your HTTPS Vercel URL), and `PERF_MODE=optimized`.
3. **Frontend (Vercel)**: Import this repo with Root Directory `frontend` and set `VITE_GRAPHQL_URL=https://<your-render-service>.onrender.com/graphql`.

---

## 7. Stress Testing & Isolated Benchmarking

To avoid benchmark contamination, run `baseline` and `optimized` against **two separate isolated databases** (`releasecheck_baseline` without `idx_releases_release_date`, and `releasecheck_optimized` with `idx_releases_release_date`) with identical seeded data and `RATE_LIMIT_MAX` raised for load testing:

```bash
cd stress-test
npm install
TARGET_URL="http://localhost:4000/graphql" CONCURRENCY_LEVELS="10,50,100,200" npm run stress
```
The runner reports mutually exclusive `ok`, `httpNon2xx`, `transportErrors` (which already includes `timeouts`), and `graphqlErrors` (HTTP 200 responses with GraphQL errors or invalid `data.releases`), plus `okReqPerSec` and `p50`/`p90`/`p97_5`/`p99` latencies.
