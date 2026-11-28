# SetuHaul

SetuHaul helps a delayed driver find a safe unloading appointment without losing the existing booking. Drivers describe the problem in English, Hindi or Hinglish; AI or a guided interpreter extracts the facts; a deterministic slot engine checks capacity and rules; a planner approves the change.

The app uses Next.js 16, TypeScript and PostgreSQL. PostgreSQL stores both relational operational data and JSONB demo sessions; a separate NoSQL service is not required.

## Start with the demo

With `PUBLIC_DEMO_MODE=true`, open `/simulator` without signing in:

1. Choose a scenario and send its sample, or write a driver message.
2. Inspect the interpreted ETA, constraints, feasible options and rejected rules.
3. Select an option to request a temporary hold, then approve or reject it from the planner desk.
4. Try a competing truck, dock outage, expired hold or human takeover and inspect the resulting trace.

Every visitor gets an isolated, two-hour PostgreSQL-backed sandbox. Demo actions do not change operational shipments, reservations, conversations or appointments, and never send WhatsApp messages. The fixture represents **4 August 2026 in Asia/Kolkata**, not today's live warehouse state. `/engine` explains the allocation rules; `/scenarios` links the documented journeys to demonstrations and implementation status.

The public dashboard, schedule, shipments and yard remain read-only operational views. Enable public access only on a deployment containing fictional data. Real staff actions, inbox, audit records, exports and settings require staff authentication at `/staff/sign-in`.

## Run locally

Prerequisites: Node.js **24 or newer**, npm, and an accessible PostgreSQL database with permission to enable `btree_gist`. Run commands from `web/`. The seed script expects the supplied sibling file `../SetuHaul_Data_Package/setuhaul_freight_operations.db`.

```bash
npm ci
cp .env.example .env.local
```

Set these values in `.env.local`:

- `DATABASE_URL`: an existing development database, for example `postgres://localhost:5432/setuhaul_dev`.
- `BETTER_AUTH_SECRET`: a random secret of at least 32 bytes.
- `BETTER_AUTH_URL=http://localhost:3000`.
- `SEED_DEMO_PASSWORD`: a password of at least 10 characters for bootstrapped staff.
- `PUBLIC_DEMO_MODE=true` to enable the public preview.

Then initialize the database and run:

```bash
npm run db:migrate
npm run db:seed
npm run db:bootstrap
npm run dev
```

`db:migrate` applies versioned SQL and Better Auth migrations, including `004_isolated_demo.sql`. It is safe to rerun and does not seed data. `db:seed` imports the original classroom snapshot into an empty database; do not use its destructive `--reset` option for routine upgrades. Staff accounts created by `db:bootstrap` use `SEED_DEMO_PASSWORD`; see the [runbook](../docs/handbook/05-runbook.md) for roles and scopes.

## Optional AI and WhatsApp

The simulator works with the guided interpreter when no model is configured. To try live interpretation, configure `AGENT_PROVIDER=openrouter`, `OPENROUTER_API_KEY`, and an `AGENT_MODEL` ending in `:free` (or use the code's default). The existing model gate also requires `MODEL_COST_ACKNOWLEDGED=true`; `AGENT_DISABLED=true` forces guided mode.

Public demo AI makes at most one model request per driver turn, allows at most **30 attempted calls per database day across the deployment**, and switches to guided mode after **eight successful model interpretations per session**. Missing credentials, disabled AI, exhausted allowances, timeouts and invalid output all produce explicitly labeled guided responses. The public endpoint refuses paid model identifiers. These limits describe application behavior; provider availability and account quotas are external.

Real WhatsApp delivery is **still blocked by account/sender provisioning and is not verified end to end**. Meta and Twilio adapters exist, but a working browser demo is not evidence of WhatsApp delivery. Complete sender configuration, webhook verification and driver enrollment before testing the live channel. Never put real credentials in source control. See the [runbook](../docs/handbook/05-runbook.md).

## Verify and deploy

```bash
npm run typecheck
npm run lint
npm test
npm run test:race
npm run build
```

Database tests default to `postgres://localhost:5432/setuhaul_test`; override with `TEST_DATABASE_URL`. They refuse database names without `_test`. `test:race` runs 100 concurrency rounds. The commands above are the verification workflow, not a claim that they have run in your environment.

For Vercel, use `web` as the project root and provide environment variables in the deployment environment. Run `npm run db:migrate:prod` against the target PostgreSQL database before serving the new API. `db:seed:prod` is for a new classroom demo database, not an application upgrade; `db:bootstrap:prod` creates demo staff only when the environment guards allow it. Set `BETTER_AUTH_URL` to the deployment URL. A build does not migrate, seed or reset the database.

## Design and limits

Read [architecture and extension guidance](docs/architecture.md), the [engine module guide](src/engine/README.md), and the existing [product and engineering handbook](../docs/handbook/README.md).

The engine performs explainable **per-shipment feasibility and ranking**. A facility-wide optimizer that redistributes many shipments or displaces existing commitments is not implemented. The public simulator exercises the same pure engine but has its own session state and simplified planner workflow; it is not the production messaging pipeline.
