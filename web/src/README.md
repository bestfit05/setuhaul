# Code map

A guide for engineers who are new to the codebase. Read this first, then the file headers: every module starts
with a short comment saying what it owns and what it must never do.

## The one-paragraph version

A driver's WhatsApp message arrives at a **channel** adapter, is stored in an **inbox** table and processed by
the **worker**. The **conversation** handler gives it to the **AI agent** (or the deterministic **fallback** when
no model is available). The agent can only act through a small set of **tools**, and every tool calls the
**domain** layer, which uses the pure **engine** to decide which dock slots are safe. Writes happen in one
database transaction with row and advisory locks, and any message to the driver is written to an **outbox** in
that same transaction. Staff use the **web app** to approve, reject or take over.

```
WhatsApp / simulator ──► channels/ ──► jobs/worker ──► channels/conversation ──► agent/ (or agent/fallback)
                                                                             │
                                                                             ▼
                                         web app (app/) ──► domain/ ──► engine/   (pure: rules F1–F11)
                                                                 │
                                                                 ▼
                                           PostgreSQL (exclusion constraint + advisory locks + outbox)
```

## Folders

| Folder | Owns | Rule of thumb |
|---|---|---|
| `engine/` | Pure slot search and the hard rules (F1–F11). No I/O except `repository.ts`, which maps DB rows in. | Same inputs → same answer. Easy to unit test. |
| `domain/` | Business operations: booking lifecycle, check-in, escalation, outbox, audit, clocks, settings, i18n. | Every write is one transaction. Never trusts the AI's free text. |
| `agent/` | The AI conversation: prompt, tool schemas, bounded tool loop, cost gate, guided fallback. | The model can only call tools, and tools are scoped to the enrolled driver. |
| `channels/` | WhatsApp transports (Meta, Twilio) and the channel-independent conversation handler. | Verify signatures, persist first, process later. |
| `jobs/` | The background worker: inbox processing, outbox dispatch, expiry of stale holds. | Database-backed queue; safe to run twice. |
| `features/` | Self-contained product areas with their own UI and services: `demo/` (Demo studio sandbox), `engine-inspector/` (Slot planner), `scenarios/`, `operations/`. | A feature may use `engine/` and `domain/`, never the other way round. |
| `app/` | Next.js routes: staff pages in `(staff)/`, API routes in `api/`, and server actions in `actions.ts`. | Pages read; actions validate input, check role and facility, then call `domain/`. |
| `components/` | Shared UI kit (`ui.tsx`), navigation and status labels. | Presentational only. |
| `lib/` | Infrastructure: database pool and transactions, auth, staff access checks. | No business rules. |

## Where to start reading

1. `engine/constraints.ts`: the rules, in plain language.
2. `domain/booking.ts`: how a request becomes a confirmed appointment, and why two trucks can never share a dock.
3. `agent/tools.ts` and `agent/run.ts`: what the AI is allowed to do.
4. `features/demo/state.ts`: the whole journey in one sandboxed service; the easiest place to experiment.

## Conventions

- **Times**: operations run on a frozen "demo clock" inside the 4 Aug 2026 snapshot (`domain/clock.ts`).
  Real time (`now()`) is used only for expiry, sessions and retries.
- **Errors**: domain code throws `DomainError(code, message)`. Tools turn it into `{ error, detail }` for the agent.
- **Formatting**: Prettier (`npm run format`), 120 columns. ESLint must be clean (`npm run lint`).
- **Tests**: `npm test` runs against an isolated `setuhaul_test` database. Concurrency tests use separate connections.
