# SetuHaul

**One late truck, one WhatsApp message, one safe new dock time.**

A delayed truck driver messages SetuHaul in **English, Hindi or Hinglish**. SetuHaul understands the message, offers only dock times that pass every warehouse rule, lets a planner approve with one click, and confirms back to the driver in their language. It **never double-books**. When nothing is safe, a coordinator gets the complete case, with tomorrow's first safe slot ready to offer.

<p>
<a href="https://setuhaul-ops.vercel.app"><b>▶ Live demo</b></a> &nbsp;·&nbsp;
<a href="docs/01-PRD.md"><b>PRD</b></a> &nbsp;·&nbsp;
<a href="docs/02-Implementation.md"><b>Implementation</b></a> &nbsp;·&nbsp;
<a href="presentation/SetuHaul-deck.pdf"><b>Pitch deck (PDF)</b></a> &nbsp;·&nbsp;
<a href="submission/setuhaul-scenarios.mp4"><b>Scenario video</b></a> &nbsp;·&nbsp;
<a href="submission/SUBMISSION.md"><b>Submission</b></a>
</p>

| Double bookings under a 10-driver race × 50 rounds | Automated tests | Live AI evaluation (EN / HI / Hinglish) | AI cost at SetuHaul's volume |
|:---:|:---:|:---:|:---:|
| **0** | **143 passing** | **9 / 9** | **$0** free model · **≈ $2.50 / month** on Claude Haiku 5.5 |

---

## Contents

- [The problem](#the-problem)
- [How it works](#how-it-works)
- [Try it in two minutes](#try-it-in-two-minutes)
- [Run it locally](#run-it-locally)
- [Documentation](#documentation)
- [Repository layout](#repository-layout)
- [Tech stack](#tech-stack)
- [Status](#status)

---

## The problem

Warehouses have a fixed number of unloading doors, each with a timetable of one-hour slots. When a truck runs late, a coordinator re-plans by phone, from memory. In a disruption, **20–35 "I'm late" messages arrive within 30 minutes** for five coordinators. Four things go wrong:

| Failure | What happens |
|---|---|
| **Conflicting promises** | Two drivers are told the same free door |
| **Infeasible promises** | The door is broken, the wrong type, or closes before the unload ends |
| **Dead ends** | Nothing fits, and nobody follows up |
| **Wasted effort** | Drivers are asked for facts the company already has |

**Top issue found in the supplied data:** four active bookings need 70–75 minutes of unloading in 60-minute slots, so they spill into the next truck's time. The supplied constraint can't see this. → [PRD §2](docs/01-PRD.md#2-context-and-data-audit)

## How it works

> **AI understands · rules decide · people approve · the database referees**

```mermaid
flowchart LR
  D["Driver on WhatsApp"] --> A["AI assistant<br/>understands the message"]
  A --> E["Rule engine<br/>11 rules"]
  E -->|safe times| O["≤3 options"]
  E -->|nothing safe| X["Coordinator case<br/>+ tomorrow's slot"]
  O --> H["Driver picks →<br/>30-min hold"]
  H --> P["Planner approves<br/>(rules re-checked)"]
  P --> C["Driver confirmed ·<br/>every board updates"]
```

| Layer | Responsibility |
|---|---|
| **AI assistant** (Anthropic SDK) | Reads messy multilingual messages and calls a small set of safe tools. It never books anything itself. |
| **Rule engine** (F1–F11) | Right facility, dock type, weight, door working, arrival buffer, driver deadline, full unload time, opening hours, other bookings, physical occupancy |
| **Booking lifecycle** | Hold → planner approval with every rule re-checked; the old booking is kept until the new one is confirmed |
| **PostgreSQL** | An exclusion constraint plus ordered locks make overlapping bookings impossible: 10 simultaneous requests, 50 rounds, exactly one winner every time |
| **Escalation** | No safe slot → a case with the full context; a coordinator can take over the chat or offer tomorrow |
| **Boards** | Approvals, Dock planner (any day, 14 ahead), Shipments and Yard all read one plan |

Full design: [Implementation](docs/02-Implementation.md).

## Try it in two minutes

1. Open **https://setuhaul-ops.vercel.app** and click **Demo studio** (no login).
2. Choose **Delay to approval** → tap the suggested driver message → pick slot **A** → click **Approve** on the planner desk.
3. Choose **Two trucks, same time** → play both drivers: the second one to pick the same slot is refused and offered fresh times.
4. Choose **Rebook to tomorrow** → offer tomorrow's slot → the driver accepts.
5. Open **Dock planner** → your simulation is drawn there; switch to **Tomorrow**.

Or watch the [2-minute scenario video](submission/setuhaul-scenarios.mp4).

## Run it locally

Needs **Node 22+** and **PostgreSQL 17**. One command, from the repository root:

```bash
./run.sh
```

It creates `web/.env.local` and the local database, installs packages, applies migrations, imports the supplied snapshot (plus an optional 5–6 Aug demo plan), creates demo staff accounts, and starts **http://localhost:3000**. It never touches a remote database.

Run the tests:

```bash
cd web && npm test
```

Re-run the integrity race:

```bash
cd web && RACE_ROUNDS=50 npx vitest run tests/concurrency.test.ts
```

Manual setup, environment variables and deployment: [web/README.md](web/README.md) · [Runbook](docs/appendix/A3-runbook.md).

## Documentation

| Document | What's inside |
|---|---|
| [**01 · PRD**](docs/01-PRD.md) | The problem on one page · data audit · users · requirements and business rules · the solution and user journeys · how safety is guaranteed · AI costing · **full scenario catalogue (36)** · success measures · risks and roadmap |
| [**02 · Implementation**](docs/02-Implementation.md) | Architecture · data-level user flow · state machines · code structure · AI integration · rule engine · concurrency · multi-day planning · database design (and conformance with the supplied schema) · deployment · testing |
| [**Pitch deck**](presentation/SetuHaul-deck.pdf) | 25 slides: problem → requirements → driver journey → planner journey → safety → proof |
| [**Scenario video**](submission/setuhaul-scenarios.mp4) | 2:42, five scenarios recorded on the live app |
| [**Submission**](submission/SUBMISSION.md) | Answers to the hackathon form |
| [**Appendix**](docs/README.md#appendix) | Problem discovery notes, decision register, verification evidence, runbook, UX notes |

## Repository layout

```
├── web/                      The application: Next.js 16 · TypeScript · PostgreSQL   ← start here
│   ├── src/                  App, agent, rule engine, domain, boards (code map: src/README.md)
│   ├── db/migrations/        001 = the supplied schema, unchanged · 002–005 = application tables
│   ├── scripts/              migrate · seed · extra demo data · staff accounts · AI evaluation
│   └── tests/                143 tests on an isolated database, incl. real concurrency
├── docs/                     01 PRD · 02 Implementation · appendix and evidence
├── presentation/             Pitch deck (PDF + source) and the video recording scripts
├── submission/               Hackathon submission: answers, PDF, scenario video
├── SetuHaul_Data_Package/    Supplied brief and 4 Aug 2026 data snapshot (unchanged)
├── setuhaul/, scenarios/     Early Python prototype, incl. the optional facility scheduler
└── run.sh                    One-command local setup
```

## Tech stack

**Next.js 16** · **React 19** · **TypeScript** · **Tailwind 4** · **PostgreSQL** (Neon) · **Anthropic SDK** with strict tool use (OpenRouter free model by default; Claude Haiku / Sonnet / Opus 5.5 supported) · **better-auth** · **Meta WhatsApp Cloud API** and **Twilio** · **Vercel** · **vitest**

## Status

| | |
|---|---|
| ✅ **Live** | https://setuhaul-ops.vercel.app on Vercel (sin1) + Neon PostgreSQL |
| ✅ **Integrity** | 0 double bookings: 10 simultaneous requests × 50 rounds, exactly one winner each round |
| ✅ **Quality** | 143 automated tests, ESLint and Prettier clean |
| ✅ **AI** | 9/9 live evaluation cases in EN / HI / Hinglish, on two consecutive runs |
| ✅ **Data** | The supplied schema is ported unchanged (18 tables, 4 views); import counts verified |
| 🟡 **WhatsApp** | Meta and Twilio adapters built and tested. The live round trip is blocked by provider trial limits (the Twilio trial has no webhook setting and refuses free text; Meta registration is incomplete). |
