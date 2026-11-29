# 07 · UX design: principles, research basis and design system

## 1. Research basis

Rules taken from published guidance, read on 28 Nov 2026:

| Rule | Source | How SetuHaul applies it |
|---|---|---|
| Operational dashboards flag what needs action now; they aren't for exploration | NN/g, *Dashboards: making charts and graphs easier to understand* | The overview opens with **Needs your attention**: requests nearing expiry, urgent cases, undelivered messages. Each row links straight to the action |
| Show quantities with position or length; colour doesn't encode magnitude | NN/g | Dock load is drawn as bars. Colour changes only past 75% |
| Never use colour alone. Pair it with text and an icon, and keep one colour per meaning | GOV.UK Tag, Carbon status pattern (WCAG 1.4.1) | `components/status.ts` maps every status code to one label, tone and icon |
| Status tags are adjectives in sentence case, not clickable, with as few statuses as possible | GOV.UK Tag | "Awaiting approval", "No longer available", "With coordinator", never `PENDING_APPROVAL` |
| Mixed groups show the highest-attention colour. Use 5–6 indicators at most | Carbon status pattern | Sidebar counters turn red only when something is urgent |
| The first table column is a human-readable identifier; headers stay visible; rows highlight on hover | NN/g, *Data tables* | Shipment and driver first, sticky headers, hover rows |
| Confirm only consequential actions; name the outcome on the button | NN/g, *Confirmation dialogs* | Approve is one click, because it is re-validated and reversible through a planner proposal. Reject opens an inline form that requires a reason, with the button labelled **Reject request** |
| Empty states say why and offer a next step; don't show "no records" while loading | NN/g, *Empty state design* | Every list has an explanatory empty state. Submit buttons show progress, e.g. "Checking dock…" |

## 2. Information architecture

The sidebar is grouped by intent, with live counters:

| Group | Screens |
|---|---|
| **Today** | Overview · Approvals (pending count) · Exceptions (open count, red if urgent) · Conversations (undelivered and takeovers) |
| **Operations** | Dock timeline · Shipments · Yard & docks |
| **Tools** | Driver simulator · Activity log · Settings (admin only) |

The top bar always shows the operational **demo time**. The signed-in person and their role are at the bottom of the sidebar.

## 3. Key screens

- **Approvals:** one card per request, ordered by the documented allocation policy. It shows **current booking → requested slot** side by side, the arrival time with its confidence, load, a refrigeration flag, and a countdown to the end of the hold. Actions are Approve (primary), Reject… (needs a reason) and Suggest another slot… (needs the driver's consent).
- **Conversations:** an inbox list (coordinator-handled chats first), then a WhatsApp-style thread. The side panel holds the takeover and hand-back controls, the assistant's interpreted facts, and open exceptions. Undelivered messages have an inline **Resend**.
- **Exceptions:** each case has a plain reason, the full story (why no slot, the driver's messages), an owner and a next action. The main button is **Open chat with driver**.
- **Driver simulator:** a WhatsApp-style phone with sample messages, plus a short explanation of the booking flow.

## 4. Design system (`web/src/components`)

- **Tokens:**
  - Neutral: slate.
  - Brand or primary: indigo.
  - Semantic: emerald (success), amber (warning), rose (danger), sky (info), violet (waiting on someone else).
  - Text: 14 px base. Headings use a semibold weight with tight tracking. Numbers use tabular figures.
- **Components:** `Badge` (maps status codes automatically), `Card`, `PageHeader`, `StatTile`, `Table`, `EmptyState`, `Dl`, `Btn`, `Submit` (pending state via `useFormStatus`), `FacilityPicker` (segmented control), `Avatar`, `relTime` ("in 24 min").
- **Accessibility:**
  - visible focus rings;
  - `aria-current` on navigation;
  - `aria-live` on chat logs;
  - icons are `aria-hidden` with text labels;
  - status never depends on colour alone;
  - layouts stack on small screens.

## 5. Known gaps

- No dark mode.
- No automated accessibility audit (axe) yet.
- Very long tables (above about 200 rows) would need pagination and filters.
