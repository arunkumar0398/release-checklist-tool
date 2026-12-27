# ReleaseCheck — Release Checklist Tool

A modern full-stack **Release Checklist Tool** built with **React + TypeScript (Vite)**, **GraphQL Yoga**, **PostgreSQL**, and **Docker**.

---

## 1. Design Decisions

1. **Single-Repository Full-Stack TypeScript**
   - `frontend/` contains the React SPA (deployable to **Vercel**).
   - `backend/` contains the GraphQL Yoga + Express API (deployable to **Render** via `backend/Dockerfile` + `render.yaml`).
   - `stress-test/` contains an `autocannon` load-testing suite to benchmark concurrent user limits before and after optimization.
2. **8 Fixed Release Steps without a Separate `steps` Table**
   - The 8 standard release steps (`code_freeze`, `tests_passing`, `build_tagged`, `security_scan`, `staging_deployed`, `qa_verified`, `prod_deployed`, `release_announced`) are defined once in `backend/src/steps.ts` and exposed via `Query.steps`.
   - Each release stores completed step IDs in a PostgreSQL `TEXT[]` column (`completed_steps`), avoiding extra joins or a redundant `steps` table.
3. **Auto-Computed Status (`planned` | `ongoing` | `done`)**
   - `status` is never manually edited. It is computed deterministically from `completed_steps`:
     - `0` steps completed → `planned`
     - `1–7` steps completed → `ongoing`
     - `8` steps completed → `done`
4. **GraphQL API Layer (`graphql-yoga`)**
   - Clean, strongly typed schema with input validation (`BAD_USER_INPUT`, `NOT_FOUND`), CORS configuration for cross-origin Vercel → Render calls, and a `/health` endpoint for container health checks.
5. **Performance Baseline vs. Optimized Mode (`PERF_MODE`)**
   - `PERF_MODE=baseline`: Simulates an unoptimized initial implementation (small DB pool `max: 2`, no read cache, no response compression, no query index).
   - `PERF_MODE=optimized` (default): Enables tuned `pg` connection pooling (`max: 25`, `keepAlive: true`), an in-memory TTL read cache invalidated on all mutations, PostgreSQL index on `(release_date DESC, created_at DESC)`, HTTP gzip compression, and tuned HTTP keep-alive timeouts.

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

-- Added in PERF_MODE=optimized
CREATE INDEX IF NOT EXISTS idx_releases_release_date
ON releases (release_date DESC, created_at DESC);
```

---

## 3. GraphQL API Endpoints

- **GraphQL Endpoint**: `POST /graphql` (and GraphiQL playground at `GET /graphql`)
- **Health Check**: `GET /health` → `{ "status": "ok", "perfMode": "optimized" }`

### Operations
- **Queries**:
  - `steps: [StepDefinition!]!` — Returns the 8 fixed release checklist steps.
  - `releases: [Release!]!` — Returns all releases ordered by `release_date DESC`.
  - `release(id: ID!): Release` — Returns a single release by UUID.
- **Mutations**:
  - `createRelease(input: CreateReleaseInput!): Release!`
  - `updateRelease(id: ID!, input: UpdateReleaseInput!): Release!`
  - `toggleReleaseStep(id: ID!, stepId: ID!, completed: Boolean!): Release!`
  - `deleteRelease(id: ID!): Boolean!`

---

## 4. Running Locally

### Option A: Docker (PostgreSQL + Backend)
```bash
docker compose up --build
```
- Backend GraphQL API: `http://localhost:4000/graphql`
- PostgreSQL: `localhost:5432` (`postgres` / `postgres`, DB `releasecheck`)

Then run the frontend SPA:
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`.

### Option B: Without Docker (with your own PostgreSQL)
```bash
# 1. Backend
cd backend
npm install
DATABASE_URL="postgresql://user:pass@localhost:5432/releasecheck" npm run dev

# 2. Frontend (in another terminal)
cd frontend
npm install
npm run dev
```

---

## 5. Automated Tests

```bash
# Backend unit + GraphQL integration tests
cd backend && npm test

# Frontend component tests
cd frontend && npm test
```

---

## 6. Deploying Online (Vercel + Render + Neon/Supabase)

1. **PostgreSQL (Neon or Supabase)**:
   - Create a free PostgreSQL database on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and copy the `DATABASE_URL` connection string.
2. **Backend (Render)**:
   - Create a new **Web Service** on [Render](https://render.com) connected to this GitHub repository (or import `render.yaml`).
   - Set environment variables:
     - `DATABASE_URL`: your Neon/Supabase PostgreSQL URL
     - `CORS_ORIGIN`: your Vercel frontend URL (e.g. `https://your-app.vercel.app`)
     - `PERF_MODE`: `baseline` (for initial stress test) or `optimized` (after optimization)
3. **Frontend (Vercel)**:
   - Import this GitHub repository on [Vercel](https://vercel.com) with Root Directory set to `frontend`.
   - Set environment variable:
     - `VITE_GRAPHQL_URL`: `https://<your-render-service>.onrender.com/graphql`

---

## 7. Stress Testing & Optimization Delta

Install stress-test dependencies:
```bash
cd stress-test
npm install
```

1. **Benchmark Initial Baseline (`PERF_MODE=baseline`)**:
   Set `PERF_MODE=baseline` on Render (or locally), then run:
   ```bash
   TARGET_URL="https://<your-render-service>.onrender.com/graphql" CONCURRENCY_LEVELS="10,25,50,100,200,400" npm run stress
   ```
   Observe the breaking point where `dropped` (timeouts / non-2xx) rises due to DB connection pool exhaustion (`max: 2`) and uncached/unindexed queries.

2. **Benchmark Optimized (`PERF_MODE=optimized`)**:
   Switch `PERF_MODE=optimized` on Render (enabling `max: 25` pooling, TTL read cache with mutation invalidation, DB index, and gzip compression) and re-run:
   ```bash
   TARGET_URL="https://<your-render-service>.onrender.com/graphql" CONCURRENCY_LEVELS="10,25,50,100,200,400" npm run stress
   ```
   Compare `req/s`, `p99` latency, and `dropped` requests to show the optimization delta.
