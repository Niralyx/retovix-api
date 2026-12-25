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
  <a href="#-current-status">Status</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-project-structure">Project Structure</a> •
  <a href="#-retovix-ecosystem">Retovix Ecosystem</a>
</p>

</div>

---

## 🏗️ Architecture Highlights

- **Database-Per-Tenant Isolation**: One shared **Platform DB** (`retovix_platform`) for accounts, sessions, tenants, plans, jobs, and daily owner summaries, plus an isolated **Tenant DB** (`t_<tenantId>`) per company switched via Mongoose `useDb()` after `BusinessGuard` has checked the member.
- **Two Entry Points, One Codebase**:
  - `src/main.ts` — HTTP API (`/v1/*` prefix, `/health/live`, `/health/ready`, Swagger at `/docs` in dev).
  - `src/worker.ts` — Background job runner polling the encrypted MongoDB `jobs` collection with atomic lease locking and exponential backoff.
- **Security-First Defaults**:
  - Argon2id password hashing + strong password checks.
  - 15-minute access tokens + `HttpOnly`, `SameSite=Lax` refresh cookies (`retovix_refresh`) with rotation and reuse detection.
  - `Origin` checks on cookie endpoints, Helmet security headers, strict CORS, and per-route throttling.
  - One response shape: `{ success, message, data, meta }` or `{ success, message, code, errors: [{ field, message }], meta }`.
- **UUID version 7 ids** everywhere (`newId()`), no ObjectId.

---

## ✅ Current Status

| Part | State |
| :--- | :--- |
| Sign-up, email code, sign-in, sessions, password reset | Built and tested |
| Business setup: tenant, subscription, private database, starting data, progress, my businesses | Built and tested |
| Business settings (`/organizations/:id/business-profile`) | Built and tested |
| Opening a business (`/organization/auth/select-tenant`) and the 8-step shop setup (`/tenant/onboarding`) | Built and tested |
| Business profile with logo (`/organizations/:id/business-profile`), GST settings and tax rates (`/tenant/gst-settings`, `/tenant/tax-rates`) | Built and tested |
| Items with variants, pictures, categories, brands and manufacturers (`/tenant/items`, `/tenant/item-options`, `/tenant/item-lists`, `/tenant/item-images`) | Built and tested |
| Import for every module with check, progress, history and undo (`/tenant/imports`); items and opening stock use it | Built and tested |
| Stock per store: ledger, adjustments with undo, opening stock (`/tenant/stock`) | Built and tested |
| POS registers and their sessions (`/tenant/registers`, `/tenant/register-sessions`) | Built and tested |
| Billing: items, scan, quote, checkout (`/tenant/pos/…`) and bills (`/tenant/sales`) | Built and tested |
| Returns and refunds with credit notes (`/tenant/sales/:id/returns`, `/tenant/returns`) | Built and tested |
| Customers (`/tenant/customers`), on bills and credit notes | Built and tested |
| Reports (`/tenant/reports`): sales, items, tax | Built and tested |
| Owner console (`/admin`): sign-in with authenticator app, shops, suspend, plan and trial, sales totals, activity | Built and tested |
| Bills on hold (`/tenant/pos/held`), cancelling (`/tenant/sales/:id/cancel`), rounding (`/tenant/billing-settings`) | Built and tested |
| Plans, 15-day trial, plan change (`/organizations/:id/subscription`) | Built and tested; no online payment yet |
| Swagger for every endpoint, one response shape | Built and tested |
| Staff and roles (`/tenant/staff`, `/tenant/roles`, `/invitations`): emailed invitations, five fixed roles, access per store | Built and tested |
| Not built yet | Custom roles, tenant SMTP, admin console, stock transfers |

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

# Start the API (port 3000). While developing it also runs the background jobs.
npm run dev
```

Swagger API docs (development only): `http://localhost:3000/docs`

| Script | Purpose |
| :--- | :--- |
| `npm run setup` | Create `.env` with generated secrets. In an existing `.env` it only adds secrets that are missing |
| `npm run dev:db` | Start local MongoDB replica set for development |
| `npm run dev` | Start NestJS HTTP server in watch mode |
| `npm run dev:all` | Everything in one window: database, API, web, admin and public site. The four projects must lie next to each other. `npm run dev:all -- web` starts only the shop app and what it needs |
| `npm run dev:worker` | Start only the worker. Needed in production (`npm run start:worker`), not while developing |
| `npm run db:sync` | Ensure explicit MongoDB indexes (`autoIndex` is disabled) |
| `npm run admin -- save you@example.com "Your Name"` | Account for the owner console: a new one, or a new password and authenticator app. Asks for the password. Also `remove <email>` and `list`. Needs `npm run build` |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run lint` | Run ESLint across `src` and `test` |
| `npm test` | Run Jest unit & integration test suites against replica-set MongoDB |
| `npm run build` | Compile production output into `dist/` |

**Live server:** see [deploy/README.md](deploy/README.md). `bash deploy/test/test.sh` tries deploy, backup and restore with Docker.

---

## 📁 Project Structure

```text
src/
├── common/
│   ├── errors/      # AppError and the list of error codes
│   ├── http/        # @Endpoint (access + Swagger), response shape, error filter, validation
│   └── utils/       # uuid.ts, crypto.ts
├── config/          # Checked settings from .env
├── database/        # Base record, platform connection, tenant databases, index sync
├── modules/
│   ├── organization/  # The customer company
│   │   ├── auth/      # Sign-up, email code, sign-in, sessions, passwords
│   │   ├── account/   # My profile
│   │   ├── access/    # Who may use a business
│   │   ├── business/  # Business types, setup, provisioning, settings
│   │   └── billing/   # Plans, trial, plan change
│   ├── mail/        # SmtpService (any server), MailService (queue + templates)
│   ├── jobs/        # Encrypted queue and runner; modules register their job types
│   ├── alerts/      # Email on server errors, heartbeat of the worker
│   └── health/
├── app.module.ts  worker.module.ts
└── main.ts  worker.ts  setup-app.ts  sync-indexes.ts  admin-accounts.ts
test/                # auth, tenants, contract (Swagger + response shape), platform, unit
```

### Add an endpoint

```ts
@Get()
@Endpoint({ summary: 'My profile', message: 'Profile loaded.', data: UserView, errors: ['NOT_FOUND'] })
```

It needs sign-in unless you add `public: true`. A test fails when an endpoint has no Swagger description.

### Send an email

```ts
await this.mail.queue({ template: 'verify-email', to, name, code });
```

Add new templates in `modules/mail/templates.ts`.

---

## 🧩 Retovix Ecosystem

| Project | Role | Repository |
| :--- | :--- | :--- |
| **Retovix API & Worker** | NestJS + Mongoose multi-tenant backend & MongoDB job worker | [Niralyx/retovix-api](https://github.com/Niralyx/retovix-api) |
| **Retovix Web** | Multi-tenant shop, POS, inventory, purchasing & branch application | [Niralyx/retovix-web](https://github.com/Niralyx/retovix-web) |
| **Retovix Admin** | Platform Owner Console for tenant lifecycle, reports & operations | [Niralyx/retovix-admin](https://github.com/Niralyx/retovix-admin) |

---

<div align="center">

Built by [Niralyx](https://github.com/Niralyx) — NestJS 11, Mongoose 9 & MongoDB Replica Set

</div>
