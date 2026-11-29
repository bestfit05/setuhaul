# 03 · User journeys and operations guide

## 1. What the status words mean

| Word | Meaning | Who sees it |
|---|---|---|
| **Suggested** | A slot that passed every rule when shown. **Not reserved.** Anyone may take it. | Driver |
| **Pending approval** (held) | The driver chose it. That dock time is blocked for 30 real minutes while a planner decides. The driver's old booking is still valid. | Driver, planner |
| **Proposed** | A planner suggested a different slot. It waits for the driver's YES. | Driver, planner |
| **Confirmed** | A planner approved, capacity was re-checked, and the booking committed. The old booking is cancelled in the same transaction. | Everyone |
| **Conflict** | At approval time the slot was no longer feasible (outage, taken). Nothing was booked, the driver was told, and the old booking stands. | Planner, driver |
| **Expired** | Nobody decided in time. The capacity is freed and the driver was told. | Planner, driver |
| **Notification failed / blocked / uncertain** | The booking state is correct, but the message to the driver didn't get through, was blocked by policy (service window, zero-cost), or has an unknown outcome. Resend from the inbox. **Never redo the booking.** | Coordinator |

## 2. Driver journeys

### 2.1 Delay to an approved replacement (happy path)

| Step | Actor | Trigger or message | System | State change |
|---|---|---|---|---|
| 1 | Driver | "Bhai tyre puncture ho gaya, der hogi" (WhatsApp) | Identity from the `wa_id` → DRV006. Thread opened. Language inferred as Hinglish. | `chat_messages`, `conversation_state` |
| 2 | Agent | — | `getDriverOperationalContext`: 2 active shipments | — |
| 3 | Agent | "Aaj aapke ek se zyada shipment hain… 1) ORD-260804-006 → Jaipur 2) ORD-260804-021 → Gurugram" | Ambiguity resolved before any change | — |
| 4 | Driver | "1" then "11:20 tak pahunch jaunga" | `recordValidatedEtaUpdate` (HIGH, ARRIVAL_DELAY) | `interpretations`, `eta_updates`, `driver_exceptions` |
| 5 | Agent | "11:20 pahunchne par yeh slots possible hain (abhi reserve nahi): 1) Dock D2 12:00-12:45 …" | `findFeasibleSlotOptions`, options persisted | `conversation_state.shown_options` |
| 6 | Driver | "1" (or "the second one") | `requestReplacementHold`: re-check, lock, insert | `booking_requests` PENDING_APPROVAL, `reservations` REQUEST |
| 7 | Agent | "Request bhej di: Dock D2, 12:00-12:45 … Warehouse approval pending hai (ref REQ-…)" | Factual template | — |
| 8 | Planner | Approvals → **Approve** | Re-validate, cancel the old appointment, create the new one, convert the reservation, add an outbox row | `appointments`, `reservations` BOOKING, `outbound_messages` |
| 9 | System | "Confirm ho gaya: Dock D2, 12:00-12:45 … Booking APT-…" | Worker dispatches | outbox DELIVERED / SENT |
| 10 | Driver (later) | "STATUS" | `getBookingRequestStatus` | — |

### 2.2 Alternate paths

| Situation | What happens |
|---|---|
| Two shipments, unclear which | One question naming both. Nothing changes until it's answered (DRV004/THR010, DRV006). |
| Vague time ("around two hours", "90 min" after a breakdown) | The agent asks whether 90 minutes is repair time or total delay, and records `duration_kind` and uncertainty. A LOW-confidence ETA gets a 60-minute buffer. |
| Language switch | "2" / "Hindi" sets the preference. Facts stay the same. |
| Stale selection | If more than 10 minutes have passed or the option changed: "Those options changed…" plus a refreshed list. Nothing is booked. |
| Competing request wins first | CONFLICT → "just taken" plus fresh options. |
| Request expires | The driver gets the "expired… your existing booking is unchanged" template. |
| New ETA while a request is pending | The newer ETA is recorded. Picking a new option supersedes the old request (WITHDRAWN). Approval re-checks against the new ETA. |
| Cancel | Pending request → withdrawn immediately. Confirmed booking → a cancellation request a planner approves. |
| Cancelled shipment (SHP1019) | "That delivery has been cancelled…". No options. |
| Unknown sender | One onboarding reply with no shipment data. A case for an admin. |
| No feasible slot (SHP1015 reefer 18:30, D5 maintenance) | Escalation case and the "passed to operations team" template. |
| Human takeover | The bot goes silent. The coordinator replies from the inbox. |

## 3. Warehouse planner journeys

### 3.1 Review and commit

1. Sign in. The dashboard shows pending approvals, consent waits, exceptions and utilisation for **your facilities only**.
2. Open **Dock timeline**: bookings (green), pending requests (amber), proposals (purple), trucks physically on a dock (blue bar), outages (red), and the demo-now line.
3. Open **Approvals**. The queue is ordered by policy: priority, then on site, then reefer/heavy, then tighter deadline, then earliest request. Each card shows the requested interval, existing commitment, latest ETA with source and confidence, load and duration, requester, and time left on the hold.
4. Choose one:
   - **Approve:** re-validates. On success, "Approved REQ → APT. Driver notified." On a conflict, "Not booked: dock is blocked by a breakdown… The driver was told and keeps their old booking."
   - **Reject:** a reason is required. It is sent to the driver verbatim.
   - **Propose instead:** pick another feasible slot. The driver must reply YES. Acceptance is never assumed.
5. **Yard & docks:** record gate-in, dock-in and unloading complete. Log a breakdown, maintenance or block. Every future commitment that overlaps the outage becomes an AFFECTED_BY_OUTAGE case. Nothing is moved silently.

## 4. Operations coordinator journeys

1. **Exceptions:** open cases sorted by urgency, with age, owner and next action. Each case holds the shipment, ETA, interpreted facts, driver constraints, options considered, why automatic options failed, and the original messages.
2. **Assign to me**, then open the conversation and click **Take over**. The bot pauses and the driver is told a coordinator has joined.
3. Coordinate the outcome with the planner (for example, a proposal from Approvals), then reply in the driver's language.
4. **Resolve** with a resolution and an optional follow-up, or **reassign** with a next action.
5. **Failed notification:** Conversations → Undelivered → **Resend**. It re-queues the same text. The booking is not touched. For UNCERTAIN messages, check whether the driver already got it.
6. **Resume automation** with a handoff note. The model context is reset, and the transcript stays visible.

## 5. Administrator journeys

1. **Staff access:** create users with a role and facility scope. Passwords are at least 10 characters. There is no public sign-up.
2. **Driver enrollment:** add a WhatsApp number for a driver (TEST or LIVE) only after the driver agrees. Seed phone numbers are fictional and must never be messaged.
3. **Policy and cost:** request and proposal holding time, zero-cost mode, daily model and WhatsApp caps, template permission, fault injection (fail the next N simulator sends for a demo), and the demo clock.
4. **Integration health:** database, AI agent (active or fallback-only, and why), WhatsApp inbound and outbound (masked identifiers), outbox status counts, usage today. **Run background jobs now.**
5. **Failed inbound events** with retry state. **Export** operational data as JSON. Backup and restore are in [05 §8](A3-runbook.md#8-backup-export-restore-and-rollback).

## 6. Standard operating procedures

| SOP | Steps |
|---|---|
| **Daily start** | Check the dashboard: undelivered messages = 0 and no urgent exceptions. Check that the admin health panel is green. Set the demo clock if demonstrating. |
| **Model outage** | Nothing to do: drivers automatically get the guided flow (menus and numbered choices). To force it, set `AGENT_DISABLED=true`. Watch Exceptions for AGENT_UNAVAILABLE. |
| **WhatsApp outage or failure** | Messages go to FAILED / UNCERTAIN, with a NOTIFICATION_FAILED case. Fix the cause (token, number, opt-in, 24h window), then Resend. Bookings are already correct. |
| **Dock breakdown** | Yard & docks → log BREAKDOWN with times → work the AFFECTED_BY_OUTAGE cases (propose new slots or take over). |
| **Policy override** (after-hours start, displacing a commitment) | Coordinator requests planner and authorised approval outside the system. The planner creates a proposal. Record the reason in the case resolution. The agent never overrides. |
| **No-slot case** | Assign, take over, agree a manual plan (another facility, overnight hold, exception approval), and resolve with that plan. |

## 7. Example conversations

**English, clarification then options**
> Driver: Traffic after Shahpura. Reaching around 11:20. Any slot after 12?
> Agent: Thanks Manoj. Your Jaipur slot is D4 10:00–11:00, which you'll miss. Is there a time unloading must finish by?
> Driver: Need to leave by 15:00.
> Agent: For an 11:20 arrival: A) D2 12:00–12:45 B) D4 12:00–12:45 C) D1 13:00–13:45. These aren't reserved yet. Want me to request one?

**Hindi, verified in the browser run**
> Driver: मैं 11:10 तक पहुँचूँगा
> System: 11:10 पहुँचने पर ये स्लॉट संभव हैं (अभी आरक्षित नहीं): 1) Dock D2 12:00-12:45 2) Dock D4 12:00-12:45 3) Dock D1 13:00-13:45
> Driver: 1
> System: अनुरोध भेजा गया: डॉक D2, 12:00-12:45 (ORD-260804-012)। वेयरहाउस की मंज़ूरी बाकी है (रेफ़ REQ-2DA35A34BA)…
> *(planner approves)* System: पुष्टि हुई: डॉक D2, 12:00-12:45 (ORD-260804-012)। बुकिंग APT-AEC140CC31।

**Refusal, and the escalation handoff**
> Driver: Evening traffic. ETA 6:30. Can the reefer unload tonight?
> System: I couldn't find a safe automatic option, so I've passed this to the operations team with all your details (case CASE-…). A coordinator will contact you. You don't need to repeat anything.
