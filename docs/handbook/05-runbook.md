# 05 · Setup, deployment and maintenance runbook

Every command below was run on macOS on 28 Nov 2026, except where it's marked **(not yet run, needs the account owner)**.

## 1. Versions (pinned in `web/package-lock.json`)

| Component | Version |
|---|---|
| Node.js | 26.4.0 (requires ≥ 24) |
| Next.js / React | 16.4.6 / 19.3.0 |
| TypeScript | 5.9.3 |
| PostgreSQL | 17.12 (local Homebrew); Neon for deployment |
| pg | 8.23.1 |
| better-auth | 1.7.28 |
| @anthropic-ai/sdk | 1.14.0 |
| zod | 4.6.7 |
| Tailwind CSS | 4.3.3 |
| vitest / tsx | 5.1.2 / 4.23.15 |

## 2. Local setup

These steps are automated and were tested.

**1. Install PostgreSQL 17 and start it.** It runs on demand, not as a login service.

```bash
brew install postgresql@17
```

```bash
LC_ALL=en_US.UTF-8 /opt/homebrew/opt/postgresql@17/bin/pg_ctl -D /opt/homebrew/var/postgresql@17 -l /opt/homebrew/var/log/postgresql17.log start
```

**2. Create the development and test databases.**

```bash
/opt/homebrew/opt/postgresql@17/bin/createdb setuhaul_dev
```

```bash
/opt/homebrew/opt/postgresql@17/bin/createdb setuhaul_test
```

**3. Install dependencies and configure the environment.**

```bash
cd web && npm ci
```

```bash
cp .env.example .env.local
```

Then edit `.env.local`:

- `DATABASE_URL`: `postgres://localhost:5432/setuhaul_dev`
- `BETTER_AUTH_SECRET`: generate one with `openssl rand -hex 32`
- `SEED_DEMO_PASSWORD`: any value of 10+ characters

**4. Create the schema, import the snapshot and create staff accounts.**

```bash
npm run db:migrate
```

```bash
npm run db:seed
```

```bash
npm run db:bootstrap
```

**5. Run the app.**

```bash
npm run dev
```

Open http://localhost:3000. The demo accounts all use `SEED_DEMO_PASSWORD`:

| Login | Role | Scope |
|---|---|---|
| admin@setuhaul.demo | Admin | both facilities |
| planner.jaipur@setuhaul.demo | Planner | FAC-JAI-01 |
| planner.gurugram@setuhaul.demo | Planner | FAC-GGN-01 |
| coordinator@setuhaul.demo | Coordinator | both facilities |

**To reset the demo data:** `npm run db:seed -- --reset`. This wipes operational and app data, keeps the staff accounts, and is refused when `SETUHAUL_ENV=production` unless `--confirm-production` is passed. Nothing resets or reseeds automatically on startup or build.

## 3. Verification commands

These were all run and passed. The results are in [06](06-verification-and-readout.md).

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

`npm test` uses the isolated `setuhaul_test` database. It refuses to run against any database whose name doesn't include `_test`.

`npm run test:race` runs the concurrency proof with 100 rounds.

## 4. AI agent setup

**Status: done locally with OpenRouter** (verified 28 Nov 2026).

**OpenRouter (recommended, used for the evaluation):**

1. Put the key in `web/.env.local`:
   ```
   AGENT_PROVIDER=openrouter
   OPENROUTER_API_KEY=<key>
   MODEL_COST_ACKNOWLEDGED=true
   ```
2. The default model is `nvidia/nemotron-3-ultra-550b-a55b:free`, which costs $0. Check the key's limit and spend with `curl -H "Authorization: Bearer $KEY" https://openrouter.ai/api/v1/key`.
3. For faster replies, set `AGENT_MODEL=anthropic/claude-haiku-5.5`. It answers in about 2 s and costs about $0.0002 per call. The probe returned a correct tool call.

Other providers:

- **Anthropic API:** set `AGENT_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`. Inference is billed per token.
- **Vercel AI Gateway:** set `AGENT_PROVIDER=gateway` and `AI_GATEWAY_API_KEY`. On Vercel, the OIDC token is used when no key is set. Every team gets a free tier, but it covers only a subset of models, and the Vercel docs don't say whether Claude is included. Check the AI Gateway dashboard before relying on it. The Anthropic-compatible base URL (`AGENT_GATEWAY_BASE_URL`) also needs checking against the current gateway docs.

Then **acknowledge the cost** by setting `MODEL_COST_ACKNOWLEDGED=true`. While zero-cost mode is on, the agent stays off until you do this. Set a daily cap in Admin → *Daily model-call cap*.

**Check it worked:** Admin → Integration health should show *AI agent: active*, and `/api/health` should show `"agent":{"active":true}`. Send a free-form message from the simulator. The banner should say *Answered by the AI agent*.

## 5. WhatsApp Cloud API setup

**Status: needs the account owner. Not done yet.**

1. Create a Meta developer account and an app of type *Business*, then add the **WhatsApp** product. You get a test phone number and a temporary 24-hour access token.
2. In *API Setup*, add your own phone as an allowed **test recipient**. The test number can only message enrolled recipients.
3. Set these environment variables:
   - `WHATSAPP_PHONE_NUMBER_ID`: the test number's ID
   - `WHATSAPP_ACCESS_TOKEN`: the token
   - `WHATSAPP_APP_SECRET`: from App settings → Basic
   - `WHATSAPP_VERIFY_TOKEN`: any random string you choose
   - `WHATSAPP_ENV=TEST`
4. Set up the webhook: Configuration → Callback URL `https://<your-app>/api/whatsapp/webhook`, with the same verify token. Subscribe to the **messages** field. Meta calls GET and the app echoes `hub.challenge`.
5. Enroll the driver: Admin → Driver WhatsApp enrollment → choose the driver, enter your test phone with country code, tick consent, set environment TEST.
6. **Test the exchange:** message the test number from that phone, for example "Running late, reaching 14:30". You should see the event in `inbound_events`, a reply on your phone, and delivery statuses updating in Conversations.
7. **Production:** verify the business, register a live number, create a system-user permanent token, set `WHATSAPP_ENV=LIVE` and enroll LIVE identities. Messages outside the 24-hour window need an approved template in Hindi and English, and templates may be billed. Template sends stay blocked until Admin → *Allow template messages* is on and zero-cost mode is off.

Test readiness and live readiness are tracked separately in [06 §6](06-verification-and-readout.md#6-known-gaps-and-remaining-owner-actions).

## 6. Vercel deployment

**Status: deployed on 28 Nov 2026** to https://setuhaul-ops.vercel.app (project `setuhaul-ops`, team `tushar-64b9`, region `sin1`).

**What was actually run:**
1. `vercel login` (the owner approved the device code).
2. `vercel link --project setuhaul-ops` from `web/`.
3. `vercel integration add neon --name setuhaul-db --billing-plan free_v3 --meta region=sin1 --meta auth=false -e production -e preview --no-env-pull`. Neon was already installed on the team.
4. `vercel env pull .env.production.local --environment production`.
5. Migrations, seed import and staff bootstrap, run against `DATABASE_URL_UNPOOLED`.
6. Nine production variables set with `vercel env add`: auth secret and URL, `SETUHAUL_ENV`, `DB_POOL_MAX`, OpenRouter provider and key, cost acknowledgement, effort, `CRON_SECRET`.
7. `vercel deploy --prod`. `web/.vercelignore` keeps every `.env*` file out of the upload.

**The generic steps below are kept for reference:**

1. **Create a free database:** Neon Free, directly at neon.tech or through the Vercel Marketplace. Copy the pooled connection string (`…?sslmode=require`).
2. **Apply migrations, seed and bootstrap from your machine:**

```bash
DATABASE_URL='<neon url>' SETUHAUL_ENV=production npm run db:migrate:prod
```

```bash
DATABASE_URL='<neon url>' SETUHAUL_ENV=production npm run db:seed:prod
```

```bash
DATABASE_URL='<neon url>' SETUHAUL_ENV=production ALLOW_DEMO_ACCOUNTS=true SEED_DEMO_PASSWORD='<choose>' BETTER_AUTH_SECRET='<same as Vercel>' npm run db:bootstrap:prod
```

3. **Create the Vercel project:**

```bash
npx vercel@latest login
```

```bash
npx vercel@latest link
```

When asked, set the root directory to `web`.

4. **Set environment variables** in Vercel → Settings → Environment Variables: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL=https://<project>.vercel.app`, `SETUHAUL_ENV=production`, `CRON_SECRET`, plus the agent and WhatsApp variables from §4–5. Don't set `ALLOW_PUBLIC_SIGNUP`.
5. **Deploy:**

```bash
npx vercel@latest deploy --prod
```

6. **Check the deployment:**
   - `curl https://<app>/api/health` returns 200 with `"database":"ok"`.
   - Sign in as the planner.
   - Run the smoke journey from [06 §4](06-verification-and-readout.md#4-live-smoke-journey-checklist).
   - Refresh, then sign in again in a new private window, and confirm the state persisted.

**Hobby plan limits** (checked against vercel.com/docs/plans/hobby on 28 Nov 2026): functions can run up to 300 s, and cron jobs are limited, so the config uses one daily job. The Hobby plan is for personal and non-commercial use; a commercial operations rollout needs a paid plan, which you'd need to authorise.

## 7. Cost controls and zero-cost mode

| Dependency | Free allowance (as checked) | What the app does |
|---|---|---|
| Vercel Hobby | Personal-use quotas | Uses `after()`, with no always-on processes |
| Neon Free | 100 CU-hours a month per project, 1 GB storage, scales to zero | Compute suspends when the quota runs out. The app returns 503 from health |
| Model inference | Not free on the Anthropic API. AI Gateway free tier covers only some models | Blocked in zero-cost mode until acknowledged. Daily cap. Fallback answers |
| WhatsApp | Service-window replies; templates may be billed | Session text only. Templates blocked. Daily send cap. BLOCKED status is shown, never a fake "sent" |

## 8. Backup, export, restore and rollback

- **Export:** Admin → *Export data (JSON)*, or `pg_dump "$DATABASE_URL" > setuhaul-$(date +%F).sql`.
- **Restore:** `psql "$DATABASE_URL" < setuhaul-YYYY-MM-DD.sql` into an empty database.
- **Roll back code:** promote the previous deployment in Vercel. Migrations only add things (they're additive), so older code runs on a newer schema. If a migration ever must be undone, write a new forward migration. Never edit applied files.
- **Neon:** use branch or point-in-time restore according to your plan.

## 9. Diagnosing problems

| Symptom | Check |
|---|---|
| Drivers get menus instead of natural replies | Admin health → AI agent reason (`NO_CREDENTIAL`, `ZERO_COST_MODE`, `DAILY_CAP`, `DISABLED`), or a `model error` in audit `MESSAGE_HANDLED` |
| WhatsApp messages not arriving | `/api/health` whatsapp.inbound. Meta webhook delivery logs. A 401 from the webhook means the app secret is wrong |
| Replies not delivered | Conversations → Undelivered. `last_error` shows the Graph API error, `service window closed`, or a cap |
| Approvals always CONFLICT | The dock outage or occupancy shown on the timeline. Check that the demo clock is where you expect |
| Jobs stuck | Admin → Run background jobs now. `inbound_events` with status FAILED and `last_error` |
