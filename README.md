# SetuHaul: one delayed truck, a clear path forward

A driver says "I'm late" on WhatsApp in **English, Hindi or Hinglish**. SetuHaul understands the message, offers only dock times that pass every warehouse rule, lets the planner approve with one click, and confirms back to the driver. It **never double-books**, and when no time is safe, a person gets the complete case at once.

**Live app:** https://setuhaul-ops.vercel.app. Open **Demo studio** to play driver and planner in about a minute.

## How it works

> **AI understands · rules decide · humans approve · the database referees**

| Layer | Responsibility |
|---|---|
| AI assistant (Anthropic SDK, free model through OpenRouter) | Reads messy multilingual messages and calls a small set of safe tools. Never books anything directly. |
| Rule engine (F1–F11) | Dock type, weight, refrigeration, outages, hours, arrival buffer, driver deadline, unload duration, other bookings, physical occupancy. |
| Booking lifecycle | Hold, then planner approval with every rule re-checked. The old appointment is kept until the new one is confirmed. |
| PostgreSQL | Exclusion constraint plus ordered advisory locks: 10 concurrent requests, 50 rounds, always exactly one winner. |
| Escalation and takeover | No safe slot → a case with full context; a coordinator can take over the chat. |

Diagrams and details: [docs/04-implementation.md](docs/04-implementation.md).

## Repository

```
web/                      The application (Next.js 16 · TypeScript · PostgreSQL)  ← start here
  src/README.md           Code map for new engineers
docs/                     01 Problem discovery · 02 PRD · 03 Solution · 04 Implementation (+ appendix)
presentation/             Pitch deck
SetuHaul_Data_Package/    Supplied brief and 4 Aug 2026 data snapshot (unchanged)
setuhaul/, scenarios/,    Early Python prototype (kept for reference; superseded by web/)
tests/
```

## Run the app locally

```bash
cd web && npm install
```

```bash
cp .env.example .env.local
```

```bash
npm run db:migrate && npm run db:seed && npm run db:bootstrap
```

```bash
npm run dev
```

```bash
npm test
```

Full setup, environment variables and deployment: [web/README.md](web/README.md) and the [runbook](docs/appendix/A3-runbook.md).

## Status

| | |
|---|---|
| ✅ Deployed | Vercel (sin1) + Neon PostgreSQL |
| ✅ Live AI | 9/9 evaluation cases in EN / HI / Hinglish, two consecutive runs |
| ✅ Quality | 123 automated tests, ESLint clean, Prettier formatted |
| ✅ Integrity | 50/50 concurrency rounds with exactly one winner |
| 🟡 WhatsApp | Meta and Twilio adapters built and tested; a live exchange is blocked by provider account limits on the free tier |
