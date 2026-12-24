<div align="center">

# ⚙️ Retovix API & Worker

**Multi-Tenant Retail & POS Backend (`api` + `worker`) built with NestJS 11, Mongoose 9, MongoDB Replica Set, Argon2id, JWT, and Nodemailer.**

<p>
  <img src="https://img.shields.io/badge/NestJS-11-DC2626?style=for-the-badge&logo=nestjs&logoColor=white" alt="NestJS 11" />
  <img src="https://img.shields.io/badge/MongoDB-Replica_Set-09090B?style=for-the-badge&logo=mongodb&logoColor=47A248" alt="MongoDB" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-DC2626?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Swagger-OpenAPI-09090B?style=for-the-badge&logo=swagger&logoColor=85EA2D" alt="Swagger" />
  <img src="https://img.shields.io/badge/Jest-30-DC2626?style=for-the-badge&logo=jest&logoColor=white" alt="Jest" />
</p>

<p>
  <a href="#-architecture-highlights">Architecture</a> •
  <a href="#-current-status-m1-complete">Status</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-project-structure">Project Structure</a> •
  <a href="#-retovix-ecosystem">Retovix Ecosystem</a>
</p>

</div>

---

## 🏗️ Architecture Highlights

- **Database-Per-Tenant Isolation**: One shared **Platform DB** (`retovix_platform`) for accounts, sessions, tenants, plans, jobs, and daily owner summaries, plus an isolated **Tenant DB** (`t_<tenantId>`) per company switched via Mongoose `useDb()` + `AsyncLocalStorage`.
- **Two Entry Points, One Codebase**:
  - `src/main.ts` — HTTP API (`/v1/*` prefix, `/health/live`, `/health/ready`, Swagger at `/docs` in dev).
  - `src/worker.ts` — Background job runner polling the encrypted MongoDB `jobs` collection with atomic lease locking and exponential backoff.
- **Security-First Defaults**:
  - Argon2id password hashing + strong password checks.
  - 15-minute access tokens + `HttpOnly`, `SameSite=Lax` refresh cookies (`retovix_refresh`) with rotation and reuse detection.
  - `Origin` checks on cookie endpoints, Helmet security headers, strict CORS, and per-route throttling.
  - Uniform `{ data, meta: { requestId } }` and `{ error, meta: { requestId } }` JSON envelopes.

---

## ✅ Current Status (M1 Complete)

| Milestone | Implemented / Planned |
| :--- | :--- |
| **M1: Foundation & Accounts (Built & Tested)** | Env validation (`src/common/env.ts`), `AppError` + `ErrorFilter` + `EnvelopeInterceptor`, `/health/live` & `/health/ready`, Swagger, `AuthController` & `MeController` (pending OTP registration, `verify-email`, `resend-otp`, `login` with lockout, `refresh`, `logout`, `logout-all`, `forgot-password`, `reset-password`, `change-password`, `sessions`, `login-history`, `/me`), encrypted `jobs` queue, `JobRunner`, `MailService` (file + SMTP), and Jest integration suite (`mongodb-memory-server` replica set). |
| **M2–M6 (Roadmap Next)** | `TenantContext` + `TenantDb` (`useDb` + `tenant_meta`), 8-step tenant provisioning, branches with per-branch business types & modules, custom roles & invitations, cross-tenant isolation test suite, catalog & stock ledger, tenant SMTP (AES-256-GCM + SSRF checks), POS/registers, purchases, returns, expenses, daily stats, and Admin 2FA console routes. |

---

## 🛠️ Quick Start

> **Prerequisites:** Node.js `20.19+`, npm `10+`, and MongoDB running as a replica set (transactions require a replica set).

```bash
# Clone the repository
git clone https://github.com/Niralyx/retovix-api.git
cd retovix-api

# Install dependencies
npm install

# Generate .env from .env.example with random development secrets
npm run setup

# Start local MongoDB replica set (stores dev data in .dev-db/)
npm run dev:db

# Build & sync MongoDB indexes
npm run build
npm run db:sync

# Start API server (port 3000) and background worker in separate terminals
npm run dev
npm run dev:worker
```

Swagger API docs (development only): `http://localhost:3000/docs`

| Script | Purpose |
| :--- | :--- |
| `npm run setup` | Create `.env` from `.env.example` with generated `JWT_USER_KEY`, `TOKEN_PEPPER`, `DATA_ENCRYPTION_KEY` |
| `npm run dev:db` | Start local MongoDB replica set for development |
| `npm run dev` | Start NestJS HTTP server in watch mode |
| `npm run dev:worker` | Start background job worker in watch mode |
| `npm run db:sync` | Ensure explicit MongoDB indexes (`autoIndex` is disabled) |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run lint` | Run ESLint across `src` and `test` |
| `npm test` | Run Jest unit & integration test suites against replica-set MongoDB |
| `npm run build` | Compile production output into `dist/` |

---

## 📁 Project Structure

```text
src/
├── common/
│   ├── app-error.ts         # Structured AppError class
│   ├── crypto.ts            # SHA-256, keyed hashes, AES-256-GCM & OTP/token helpers
│   ├── env.ts               # Startup environment validation
│   └── http.ts              # Request ID middleware, ValidationPipe, EnvelopeInterceptor, ErrorFilter
├── platform/
│   ├── auth/                # AuthController, MeController, AuthService, SessionsService, AuthGuard, DTOs
│   ├── db/                  # Mongoose schemas & explicit index sync (ensure-indexes.ts)
│   ├── health/              # /health/live & /health/ready
│   ├── jobs/                # MongoDB job queue (JobsService) & worker loop (JobRunner)
│   ├── mail/                # Nodemailer transport / .dev-mail output & email templates
│   └── platform.module.ts
├── app.module.ts            # HTTP server root module
├── main.ts                  # HTTP bootstrap
├── setup-app.ts             # Shared Express/Helmet/CORS/Swagger/Pipe setup (reused by tests)
├── worker.module.ts         # Worker root module
└── worker.ts                # Worker bootstrap
test/
├── auth.spec.ts             # Registration, OTP, lockout, refresh rotation, reset flows
├── platform.spec.ts         # Health, throttling, encrypted jobs, atomic lease & retry tests
└── unit.spec.ts             # Env, crypto, password rules
```

---

## 🧩 Retovix Ecosystem

| Project | Role | Repository |
| :--- | :--- | :--- |
| **Retovix API & Worker** | NestJS + Mongoose multi-tenant backend & MongoDB job worker | [Niralyx/retovix-api](https://github.com/Niralyx/retovix-api) |
| **Retovix Web** | Multi-tenant shop, POS, inventory, purchasing & branch application | [Niralyx/retovix-web](https://github.com/Niralyx/retovix-web) |
| **Retovix Admin** | Platform Owner Console for tenant lifecycle, reports & operations | [Niralyx/retovix-admin](https://github.com/Niralyx/retovix-admin) |
| **Retovix Project Flow** | Interactive architecture blueprint, flow diagrams, UI inventory & user guide | [Niralyx/retovix-project-flow](https://github.com/Niralyx/retovix-project-flow) |

---

<div align="center">

Built by [Niralyx](https://github.com/Niralyx) — NestJS 11, Mongoose 9 & MongoDB Replica Set

</div>
