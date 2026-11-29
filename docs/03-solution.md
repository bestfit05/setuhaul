# 03 · Solution

> **In one line:** a driver says "I'm late" on WhatsApp, in English, Hindi or Hinglish. SetuHaul understands the message, offers only dock times that are truly safe, lets the warehouse planner approve with one click, and tells the driver. When no time is safe, a person gets the complete case at once.

## 1. The idea

Three jobs that are mixed together today are given to the party best at each one:

| Job | Who does it | Why |
|---|---|---|
| **Understand** what the driver means ("tyre puncture, 11:20 tak pahunchunga") | An **AI assistant** | Language is messy. AI handles Hindi, Hinglish and vague phrasing well. |
| **Decide** whether a dock time is safe | A **rule engine** (11 hard rules) | Safety must be exact and repeatable. The AI can explain a rule but can never bend one. |
| **Commit** the change | The **warehouse planner** | A human stays accountable for capacity. Nothing is booked without approval. |

The **database** is the referee: even if 10 drivers ask for the same slot at the same second, exactly one gets it.

## 2. How it solves the four problems from discovery

| Problem (see [01](01-problem-discovery.md)) | What SetuHaul does |
|---|---|
| **Conflicting promises.** Two drivers are promised the same slot. | Choosing a slot creates a short, expiring *hold*. A database constraint makes overlapping bookings impossible, and approval re-checks everything. Proven with 10 concurrent requests × 50 rounds: always exactly one winner. |
| **Infeasible promises.** Wrong dock, broken dock, outside hours, unload too long. | Every option passes 11 rules: dock type, weight, refrigeration, outages, opening hours, arrival buffer, driver deadline, full unload duration, and more. Options that fail are never shown. |
| **Dead ends.** "We'll update you." | When no slot is safe, a case opens automatically for a coordinator. It carries the shipment, the driver's constraints and why each option failed. The coordinator can take over the chat. |
| **Wasted effort.** Drivers are asked for facts the system has. | The assistant already knows the driver's shipment, appointment, dock and rules. It asks only for what it can't know, such as the arrival time or the finish deadline. |

## 3. What each person experiences

**Driver (WhatsApp, no app, no login)**
1. Sends "Traffic hai, 11:30 tak pahunchunga."
2. Gets back, in the same language, two or three safe slots: "A. D2 12:00–12:45, B. D4 12:00–12:45".
3. Replies "A". The slot is held, and the driver is told it awaits warehouse approval.
4. Gets the confirmation when the planner approves, or a clear next step if the planner doesn't.

**Warehouse planner (web)**
- An *Approvals* queue shows each held request with the slot, the reason it fits, and when the hold expires.
- **Approve** re-checks all rules first; **Reject** requires a reason. The old appointment stays until the new one is confirmed.
- The dock timeline, yard view and shipments list show the day at a glance.

**Operations coordinator (web)**
- An *Exceptions* list holds cases the system could not resolve safely, with full context.
- **Take over** pauses the assistant so the coordinator can reply personally, then hand back.

**Administrator (web)**
- Manages staff roles and facility access, driver WhatsApp enrolment (with consent), policy (how long holds and proposals last) and AI cost limits.

## 4. What we built

| Capability | Status |
|---|---|
| Multilingual AI assistant (EN / HI / Hinglish), with guided fallback when AI is unavailable | ✅ Live AI verified: 9/9 evaluation cases on two runs |
| Rule engine F1–F11 with explainable rejections | ✅ Unit and scenario tested |
| Hold → approve / reject / expire / withdraw lifecycle, replacement without losing the old booking | ✅ Tested |
| Concurrency-safe booking (database constraint + ordered locks) | ✅ 50/50 race rounds clean |
| Escalation and human takeover | ✅ Tested |
| Staff web app: overview, approvals, exceptions, conversations, dock timeline, yard, shipments, slot planner, activity log, settings | ✅ Deployed |
| **Demo studio**: guided, private sandbox where anyone can play driver and planner | ✅ Deployed |
| WhatsApp channel (Meta Cloud API and Twilio adapters, signed webhooks, delivery tracking) | 🟡 Built and unit-tested; live exchange blocked by provider account limits ([A4](appendix/A4-verification-and-readout.md)) |
| Cost guard for the AI (daily call cap, monthly budget) | ✅ |

## 5. Design principles

1. **AI understands, rules decide, humans approve.** The model has no tool that books anything directly.
2. **Never promise what the dock can't honour.** Showing an option reserves nothing; holding is temporary; approval re-checks.
3. **No dead ends.** Every conversation ends in a booking, a clear "no", or a human with the full story.
4. **Same facts in every language.** Confirmations are generated from validated fields, never from the model's free text.
5. **Safe by default.** Unknown senders learn nothing; one driver can never touch another's shipment; secrets never reach the browser.

## 6. Measuring success

| Measure | How to read it |
|---|---|
| Median time from driver message to options | Target: under 1 minute (today: a phone call plus manual checks) |
| Share of delays resolved without a coordinator | Higher is better; escalations should be the true exceptions |
| Double-bookings and infeasible confirmations | Must be **zero** |
| Hold expiry rate | High values mean planners need faster alerts |
| Escalation age | How quickly a person picks up the cases the system couldn't settle |

## 7. What's next

1. Connect live WhatsApp (Meta test number or a paid Twilio sender), then run the end-to-end journey.
2. Planner alerts (push / WhatsApp) for holds about to expire.
3. Live GPS / ETA feeds to reduce manual arrival updates.
4. An optimiser that suggests re-sequencing the whole dock day during disruptions.
