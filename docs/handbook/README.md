# SetuHaul Product and Engineering Handbook

SetuHaul is a multilingual driver-exception and dock-booking service. Drivers report delays on WhatsApp (English, Hindi or Hinglish), see feasible replacement dock slots, and request one. A warehouse planner approves it in the web app, and the driver is told the outcome. Cases with no safe automatic outcome go to a human coordinator with the complete record.

## Delivery status (28 Nov 2026)

**Status: deployed at https://setuhaul-ops.vercel.app, with the real AI verified live. WhatsApp is still pending.**

| Milestone | Status | Evidence |
|---|---|---|
| PostgreSQL schema, seed import, integrity constraints | Done, verified locally | All 18 tables import with matching counts. [06 §2](06-verification-and-readout.md#2-automated-test-results) |
| Domain engine: feasibility, holds, approval, expiry, cancellation | Done, verified | 42 automated tests pass |
| Integrity proof (10 concurrent requests, separate connections) | Done, verified | 50 of 50 rounds produced exactly one winner and no overlaps |
| Planner, coordinator and admin web UI with authentication | Done, verified in a local browser | Bilingual journey from driver to planner run through the real UI |
| Deterministic bilingual guided fallback | Done, verified | Conversation tests and the browser run |
| Real AI agent (Anthropic SDK → OpenRouter, free model `nvidia/nemotron-3-ultra-550b-a55b:free`) | Done, verified live | 9/9 live evaluation cases on two consecutive runs; Hinglish reply verified in the browser. [evidence](evidence-agent-eval.md) |
| **WhatsApp Cloud API** | **Code complete. Not connected.** | Signature, webhook and dispatch code is written. Needs a Meta developer app and test number. |
| Vercel deployment (Hobby, region sin1) with Neon Free (sin1) | Done | https://setuhaul-ops.vercel.app. Health 200: DB ok, migrations 003, agent active. Snapshot import validated on Neon. [06 §4](06-verification-and-readout.md#4-live-smoke-journey-checklist) |

Not yet claimed: any WhatsApp message sent or received.

## Contents

| # | Document | For |
|---|---|---|
| 01 | [Problem discovery and solution note](01-problem-discovery.md) | Business stakeholders and everyone |
| 02 | [Product requirements (PRD)](02-prd.md) | Product, engineering, QA |
| 03 | [User journeys and operations guide](03-journeys-and-operations.md) | Planners, coordinators, admins |
| 04 | [Technical design and implementation guide](04-technical-design.md) | Engineers |
| 05 | [Setup, deployment and maintenance runbook](05-runbook.md) | Engineers and the account owner |
| 06 | [Scenarios, verification evidence, traceability, decision register, client readout](06-verification-and-readout.md) | Reviewers, operations lead |
| 07 | [UX design: principles, research basis and design system](07-ux-design.md) | Designers, engineers, reviewers |

## Mapping to the brief's six submission items

| Brief item | Where |
|---|---|
| 1. Problem Definition Sheet and data audit | [01](01-problem-discovery.md) §3–4 (every issue comes with the query that proves it) |
| 2. Decision register | [06](06-verification-and-readout.md) §5 |
| 3. Working prototype | `web/` (Next.js app). Versions are in [05](05-runbook.md) §1 |
| 4. Scenario run | [06](06-verification-and-readout.md) §1 (catalog), plus `web/tests/` (repeatable scripts) |
| 5. Integrity proof | `web/tests/concurrency.test.ts`. Results in [06](06-verification-and-readout.md) §3 |
| 6. Client readout | [06](06-verification-and-readout.md) §7 |

## Repository layout

```
SetuHaul_Data_Package/   supplied evidence (unchanged)
web/                     the application (Next.js 16, TypeScript, PostgreSQL)
  db/migrations/         versioned SQL (001 seed schema port, 002 app tables, 003 ordering guard)
  scripts/               migrate, import-seed, bootstrap-staff
  src/domain/            feasibility, booking lifecycle, escalation, outbox, i18n, clocks, settings
  src/agent/             prompt, tools, model loop, guided fallback
  src/channels/          WhatsApp Cloud API, channel-independent conversation handler
  src/jobs/              inbox / outbox / expiry worker
  src/app/               web UI (staff), API routes (webhook, health, jobs, export, auth)
  tests/                 integration, concurrency and conversation tests (isolated test DB)
setuhaul/, scenarios/    earlier Python prototype (kept for reference; superseded by web/)
docs/handbook/           this handbook
```
