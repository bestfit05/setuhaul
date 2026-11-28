# SetuHaul web app

Multilingual driver-exception and dock-booking service: a Next.js 16 + TypeScript + PostgreSQL app with a Claude tool-calling agent, the WhatsApp Cloud API, and a planner/coordinator/admin web UI.

The full documentation is in the **[SetuHaul Product and Engineering Handbook](../docs/handbook/README.md)**.

## Quick start (local)

**1. Configure the environment.**

```bash
cp .env.example .env.local
```

Then set `DATABASE_URL`, `BETTER_AUTH_SECRET` and `SEED_DEMO_PASSWORD` in `.env.local`.

**2. Install dependencies.**

```bash
npm ci
```

**3. Create the schema, load the snapshot and create staff accounts.**

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run db:bootstrap
```

**4. Run the app.**

```bash
npm run dev
```

## Checks

```bash
npm run typecheck
```

```bash
npm run lint
```

```bash
npm test
```

```bash
npm run test:race
```

```bash
npx next build
```

The tests run against `postgres://localhost:5432/setuhaul_test` by default (override with `TEST_DATABASE_URL`). They refuse to run against any database whose name doesn't include `_test`.

## Scripts

| Script | Does |
|---|---|
| `db:migrate` | Applies `db/migrations/*.sql` once each, plus the auth tables |
| `db:seed [-- --reset]` | Imports the supplied SQLite snapshot (read-only source) and validates counts |
| `db:bootstrap` | Creates the demo staff accounts with `SEED_DEMO_PASSWORD` |
| `*:prod` variants | Same, reading the environment from the shell (for Neon) |
| `test`, `test:race` | Vitest suites. The concurrency proof runs 100 rounds with `test:race` |

Deployment, WhatsApp and AI setup are covered in the [runbook](../docs/handbook/05-runbook.md).

## Public demo access

Set `PUBLIC_DEMO_MODE=true` to open the dashboard, dock timeline, shipments and yard without a login. `/login` redirects to the dashboard. The public preview is read-only and never starts background jobs or permits model calls, notifications, booking changes, staff management or exports. Conversations and audit records remain staff-only.

Staff sign in at `/staff/sign-in` for operational actions and settings. Existing staff accounts and role/facility scopes are unchanged. Leave public demo mode disabled for deployments containing real operational data.
