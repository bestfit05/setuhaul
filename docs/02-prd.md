# 02 · Product requirements document (PRD)

## 1. Personas and jobs to be done

| Persona | Job to be done | Channel |
|---|---|---|
| Driver | "Tell SetuHaul I'm late, and get a dock time that actually works without long calls." | WhatsApp (no login) |
| Warehouse planner | "Accept only arrivals my docks and crew can handle, and see the day at a glance." | Web, scoped to facility |
| Operations coordinator | "Own the cases the bot can't settle, talk to the driver directly, and recover failed messages." | Web |
| Administrator | "Control who can do what, which numbers are enrolled, policy and cost limits, and integration health." | Web |

## 2. Functional requirements

Priority: **M** = MVP must, **S** = should, **O** = optional. Status: ✅ implemented and tested · 🟡 implemented, live verification pending · ⬜ not built.

| ID | Requirement | Pri | Status | Implementation | Verification |
|---|---|---|---|---|---|
| FR-01 | Staff authentication (better-auth), with role and facility scope enforced on the server. Drivers are authorised only by an enrolled channel identity, never by IDs in message text. Unknown senders learn nothing. | M | ✅ | `lib/staff.ts`, `channels/conversation.ts`, `channel_identities` | conversation tests: unknown sender, injection; browser sign-in |
| FR-02 | Multilingual EN / HI / Hinglish. The language is inferred, offered and kept, and can be switched without losing context. Booking facts stay identical across languages. | M | ✅ | `domain/i18n.ts`, `conversation.ts`, prompt | Hindi and Hinglish tests, language switch test, browser Hindi run |
| FR-03 | A real provider-backed AI path plus a deterministic bilingual fallback | M | ✅ | `agent/run.ts` (Anthropic SDK → OpenRouter), `agent/fallback.ts` | Live evaluation 9/9 (`evidence-agent-eval.md`), fake-model tests |
| FR-04 | Validated interpretation record: intent, ETA or range, uncertainty, repair-vs-arrival, constraints, consent, source messages, missing fields, next action, provenance | M | ✅ | `interpretations` table, `recordValidatedEtaUpdate` | conversation tests |
| FR-05 | Read current context (ETA, appointment, rules, outages, holds, yard). Never ask for backend facts. Resolve multiple shipments before changing anything. | M | ✅ | `getDriverOperationalContext`, `loadShipment` | DRV006/DRV004 disambiguation tests |
| FR-06 | Feasibility rules F1–F11 and a stable ranking. The supplied view is not the whole check. | M | ✅ | `domain/feasibility.ts` | `tests/feasibility.test.ts` (11 cases) |
| FR-07 | Suggestions never reserve. "The second one" resolves against the options actually shown. Stale options are refreshed before anything is booked. | M | ✅ | `shown_options`, `requestReplacementHold` | "second one", stale-option and ask-only tests |
| FR-08 | One active booking per slot, one current appointment per shipment, no overlapping dock intervals. Multi-slot unloads. Locks plus constraints. | M | ✅ | migrations 001/002, `lockDocks`, exclusion constraint | `tests/concurrency.test.ts` |
| FR-09 | Lifecycle: request, proposal, approval, rejection, expiry, withdrawal, cancellation, replacement, conflict. The old booking is kept until the replacement commits. | M | ✅ | `domain/booking.ts` | `tests/booking.test.ts` |
| FR-10 | WhatsApp Cloud API: GET verify, raw-body signature check, text and interactive messages, statuses, dedupe, out-of-order handling, persist before acknowledging | M | 🟡 | `channels/whatsapp.ts`, `api/whatsapp/webhook` | Unit-level logic tested. Live Meta exchange pending |
| FR-11 | Transactional outbox, bounded retries, UNCERTAIN state, operator resend, pause automation during takeover | M | ✅ | `domain/outbox.ts`, `jobs/worker.ts` | approval-notification and human-mode tests; fault injection |
| FR-12 | Escalation with full context, plus assign, reassign, resolve and aging | M | ✅ | `domain/escalation.ts`, `/exceptions` | no-slot test; browser |
| FR-13 | Dashboard, shipments, dock timeline, approvals, yard, inbox, exceptions, audit, admin and health, with loading, empty, permission, conflict and failure states | M | ✅ | `src/app/(staff)/*` | browser walkthrough |
| FR-14 | Facility scheduling optimiser | O | ⬜ in web app (prototype exists in the Python `setuhaul/policy.py`) | — | — |

## 3. Non-functional requirements

| ID | Requirement | Target | Measured |
|---|---|---|---|
| NFR-01 | No correctness-critical state lives in memory or the browser | All state in PostgreSQL | Yes. Conversation, options, holds, jobs and the outbox are all tables |
| NFR-02 | Integrity across instances | Constraint plus advisory locks | 50 of 50 race rounds clean |
| NFR-03 | Webhook acknowledgement | Persist and return 200 well inside Meta's timeout | Code path is a few `INSERT`s. Not load-tested |
| NFR-04 | Agent bounds | 8 steps, 4k output tokens per step, 25 s timeout, 1 retry | Enforced in `agent/run.ts`, `agent/model.ts` |
| NFR-05 | Secrets | Server-side only. Admin UI shows masked status | Yes |
| NFR-06 | Cost | Zero-cost mode blocks billable calls. Daily caps | Yes (`cost_controls`) |
| NFR-07 | Clocks | Demo clock for operations, real clock for security, expiry and transport | Tested: expiry uses DB `now()` |
| NFR-08 | Accessibility | Keyboard focus, labels, status roles, mobile layout | Partial. Manual check only |

## 4. Business policies (plain language)

- **Approval:** a driver can request a feasible replacement, but it becomes confirmed only after a warehouse planner approves it. Automatic confirmation is off.
- **Hold:** choosing an option creates a request that blocks that dock time for **30 real minutes**. If no planner decides in time, it expires, the time is freed and the driver is told. An expired request never blocks capacity, even before a cleanup job runs.
- **Old booking protection:** the driver keeps their current appointment until the replacement is approved and committed in the same transaction.
- **Competition:** whoever commits first gets the slot. Everyone else gets an accurate "just taken" message with fresh options. Work already unloading is never displaced. Confirmed commitments change only through an approved request.
- **Priority and fairness:** chat booking is first committed, first served. When a planner chooses between competing requests, the documented order is: CRITICAL > HIGH > NORMAL > LOW, then truck already on site, then hard-to-place (reefer or heavy), then tighter driver deadline, then earliest request. Ties break on request ID. The AI may not apply any other ordering.
- **Proposal:** a planner may propose a different slot. It is reserved for 30 minutes and needs the driver's explicit YES.
- **Cancellation:** a driver can withdraw a pending request at any time. Cancelling a confirmed appointment needs planner approval.
- **Escalation:** no feasible slot, an after-hours start, safety, penalties, contradictory data, a request for a person, unclear after two questions, or a failed notification → a case for a coordinator.
- **Language:** inferred from the first message, offered once, and kept. "1", "2" and "3" choose a language only when no numbered menu is open.

## 5. User stories and acceptance criteria (selection)

| Story | Acceptance criteria | Test |
|---|---|---|
| As a driver, I report a delay in Hinglish and get options | Given an enrolled DRV006 with two active shipments, when they write "Bhai tyre puncture ho gaya", then they're asked which shipment. After choosing and giving 11:20, they see 1–3 feasible slots after 11:50, and nothing is reserved. | `conversation.test.ts` "Hinglish delay…" |
| As a driver, I pick "the second one" | The request uses exactly the second persisted option. If it's no longer feasible, the driver gets refreshed options and nothing is booked. | "second one", "stale selection" |
| As a planner, I approve safely | Approving re-checks capacity. If a breakdown was logged since, the result is CONFLICT and the driver keeps their old booking. | `booking.test.ts` "outage logged after the request" |
| As a coordinator, I take over | In human mode the bot sends nothing. Replies are queued. Resuming clears the model context. | "human takeover silences the bot" |
| As the business, no double booking | 10 simultaneous requests → exactly one PENDING_APPROVAL. Losers get CONFLICT with alternatives. No overlapping intervals. | `concurrency.test.ts` |

## 6. Message examples

Driver-facing booking facts are generated from templates in `domain/i18n.ts`, never from model free text:

| Event | English | Hindi | Hinglish |
|---|---|---|---|
| Request created | Requested: Dock D2, 12:00-12:45 for ORD-260804-012. Pending warehouse approval (ref REQ-…). | अनुरोध भेजा गया: डॉक D2, 12:00-12:45 (ORD-260804-012)। वेयरहाउस की मंज़ूरी बाकी है… | Request bhej di: Dock D2, 12:00-12:45… Warehouse approval pending hai… |
| Approved | Confirmed: Dock D2, 12:00-12:45 … Booking APT-… | पुष्टि हुई: डॉक D2, 12:00-12:45 … | Confirm ho gaya: Dock D2, 12:00-12:45 … |
| Rejected | …was not approved: {reason}. Your existing booking is unchanged. | …मंज़ूर नहीं हुआ: {reason}… | …approve nahi hui: {reason}… |
| Escalated | I couldn't find a safe automatic option… (case CASE-…) | मुझे कोई सुरक्षित स्वचालित विकल्प नहीं मिला… | Koi safe automatic option nahi mila… |

## 7. Release criteria

MVP release needs all of these:

- every M requirement ✅;
- live verification of FR-03 (real model) and FR-10 (WhatsApp test number);
- a deployed URL with health checks green;
- the concurrency test passing against the deployed database;
- this handbook updated with live evidence.

Items still open are listed in [06 §6](appendix/A4-verification-and-readout.md#6-known-gaps-and-remaining-owner-actions).
