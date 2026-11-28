# SetuHaul: project status and hand-off prompt

Paste everything below the line into a new AI session, or give it to a teammate, to continue the work with full context. It is accurate as of **28 Nov 2026**. It contains no secrets; those live only in the git-ignored `web/.env.local` and `web/.env.production.local` files, and in Vercel.

---

You are joining a hackathon team (FDE Academy, 4 people) building **SetuHaul**, a multilingual driver-exception and dock-booking service for the "SetuHaul Logistics" FDE challenge. Below is the complete status: what is built, how it works, what has been verified, and what is left. Continue from here. Do not rebuild what exists, and never invent credentials, test results or URLs.

## 1. The problem

Truck drivers heading to SetuHaul warehouses (Jaipur DC, Gurugram DC) get delayed. Today they phone a coordinator, who re-books dock slots by hand on spreadsheets. Slots get double-booked, docks sit idle, and drivers get no reliable answer. The goals:

- A driver reports a delay on **WhatsApp** in English, Hindi or Hinglish.
- The system shows only **feasible** replacement dock slots.
- The driver picks one and a **warehouse planner approves** it. There is no auto-confirm.
- The driver is told the outcome.
- Anything unsafe or ambiguous **escalates** to a human coordinator with the full record.
- **Two drivers can never hold the same dock time**, even under concurrent requests.

## 2. What is built (all in this repository)

| Area | What exists |
|---|---|
| Application | `web/`: Next.js 16 (App Router, server actions), React 19, TypeScript, Tailwind 4 |
| Database | PostgreSQL. Migrations in `web/db/migrations/`: 001 ports the supplied 18-table seed schema and 4 views, 002 adds the app tables, 003 adds ordering guards. `web/scripts/import-seed.ts` imports the supplied SQLite data (`SetuHaul_Data_Package/setuhaul_freight_operations.db`) and validates row counts. |
| Integrity | Exclusion constraint `ex_no_overlapping_active_dock_time` (btree_gist, on dock and time range, for active reservations); per-dock advisory locks taken in sorted order; holds that expire automatically after 30 real minutes |
| Domain engine | `web/src/domain/`: feasibility rules F1–F11 (dock type, refrigeration, weight, opening hours, outages, ETA plus a buffer of 30/45/60 min by confidence, driver hours, consecutive slots for long unloads, the 21:00 rule, occupancy, overruns). Booking lifecycle: pending approval, proposed to driver, approved, rejected, expired, withdrawn, conflict. Cancellation, escalation, transactional outbox, audit log, EN/HI/Hinglish templates. Two clocks: a frozen demo clock (2026-08-04 09:40 IST) for operations, and the real clock for expiry and sessions. |
| AI agent | `web/src/agent/`: official Anthropic SDK with a bounded tool loop (at most 10 steps) and 11 strict, zod-validated tools bound to the enrolled driver. Runs through **OpenRouter** on the free model `nvidia/nemotron-3-ultra-550b-a55b:free`; can be switched to Anthropic or Vercel AI Gateway. Guardrails: repeat-call guard, auto-escalation when no slot is feasible, plain-text WhatsApp formatting. Cost gate: daily cap of 150 calls and a monthly budget of $4.50. A deterministic bilingual **guided fallback** answers when no model is available. |
| Channels | `web/src/channels/`: one channel-independent conversation handler; Meta WhatsApp Cloud API adapter (HMAC-verified webhook); **Twilio** WhatsApp adapter (signature-verified, `WHATSAPP_TRANSPORT=twilio`); and a built-in WhatsApp-style **simulator** in the web app |
| Worker | `web/src/jobs/worker.ts`: leased inbox processing, outbox dispatch with retries and delivery statuses, and expiry of stale holds |
| Web UI | Staff app with login (better-auth, roles ADMIN / PLANNER / COORDINATOR, facility scoping). Pages: Dashboard, Approvals, Simulator, Inbox, Exceptions, Schedule, Shipments, Yard, Audit, Settings. Redesigned for a clean, simple look (see `docs/handbook/07-ux-design.md`). |
| Tests | `web/tests/`: 52 vitest tests on an isolated test database, covering feasibility, booking, concurrency, conversation, notifications, budget and Twilio |
| Docs | `docs/handbook/`: problem discovery, PRD, journeys, technical design, runbook, verification and readout, UX design, plus evidence files. `BRD_Solution_Section_Draft.md` is the BRD solution section. |
| Earlier prototype | `setuhaul/`, `scenarios/`, `tests/` (Python), superseded by `web/` but kept for reference |

## 3. Verified results

- **Tests:** all 52 automated tests pass.
- **Integrity proof:** 10 concurrent requests over separate connections, repeated for 50 rounds. Every round produced exactly one winner and no overlapping reservations. Approval racing against expiry and against withdrawal was also tested.
- **Live AI evaluation:** 9 of 9 cases passed on two consecutive runs (`docs/handbook/evidence-agent-eval*.md`), including Hindi and Hinglish replies. Model spend so far is about $0.0005.
- **Deployment:** live at **https://setuhaul-ops.vercel.app** (Vercel Hobby, region sin1) with a Neon Free Postgres database (sin1). `GET /api/health` returns: database ok, migrations at 003, agent active, WhatsApp transport twilio, inbound and outbound configured.
- **Security checks:** an unsigned Twilio webhook POST gets 403; the Meta webhook verify handshake works.

## 4. WhatsApp status (the main open item)

- **Twilio:** credentials saved and valid (Trial account), pushed to Vercel, and the test driver is enrolled in production. Driver DRV012 (Arjun Das, shipment SHP1012, Delhi to the Jaipur DC) is linked to the team's test phone.
- **Blocker:** the new-style Twilio **trial** "Try out WhatsApp" sandbox (+1 737 250 8034, join code `join twilio-trial`) receives the driver's messages, but it
  1. offers no webhook setting in the console, so messages never reach the app, and
  2. rejects free-text replies ("ContentSid Required", error 21654); templates are also locked on trial (error 20003).
- **Ways forward:**
  - (a) **Meta WhatsApp Cloud API test number.** Free, and the code is ready: set `WHATSAPP_TRANSPORT=meta` and the Meta variables (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`). The webhook URL is `/api/whatsapp/webhook`. The team previously got stuck at Meta's email-verification step.
  - (b) **Upgrade Twilio** (paid). This unlocks the classic sandbox with a webhook. Set the inbound URL to `https://setuhaul-ops.vercel.app/api/twilio/whatsapp` (POST) and update `TWILIO_WHATSAPP_FROM` to the sandbox number shown.
- Until then, the in-app **Simulator** demonstrates the full driver journey end to end.

## 5. How to run locally

```bash
brew services start postgresql@17   # or pg_ctl; the databases are setuhaul_dev and setuhaul_test
cd web && npm install
cp .env.example .env.local          # then fill in the values
npm run db:migrate && npm run db:seed && npm run db:bootstrap
npm run dev                         # http://localhost:3000
npm test                            # 52 tests on the isolated test DB
```

Demo staff accounts (the password is `SEED_DEMO_PASSWORD` in your env file): `admin@`, `planner.jaipur@`, `planner.gurugram@`, `coordinator@setuhaul.demo`. The full steps are in `docs/handbook/05-runbook.md`.

## 6. Remaining to-do list

1. Connect live WhatsApp through route (a) or (b) above, then run the live journey: driver message → AI reply with slots → driver picks one → planner approves in the web app → driver gets the confirmation.
2. Run the full web journey on the production site as the planner and record the evidence in `docs/handbook/06-verification-and-readout.md`.
3. Optionally, run the concurrency test against a Neon test branch.
4. After the hackathon: **rotate** the OpenRouter key, the AI Gateway key and the Twilio Auth Token (it was shared in chat), and turn on Vercel 2FA.
5. Update the handbook's WhatsApp status once a live message works.

## 7. Rules to keep

- Never invent credentials, results or URLs. The simulator does not count as WhatsApp verification.
- Secrets stay out of git (`.env*` is ignored). Never print them.
- Every replacement booking needs planner approval, and the old appointment is kept until then.
- Seed phone numbers are fictional and must never be messaged. Only enroll numbers whose owner has agreed.
