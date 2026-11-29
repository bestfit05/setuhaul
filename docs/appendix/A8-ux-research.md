# SetuHaul usability redesign: research and design decisions

Reviewed **29 November 2026**. This record connects published guidance and a code-level interface audit to the redesign. It is a design rationale, not a claim of interviews, field research, measured usability improvement or certification.

## Product task and audience

The operator needs to answer: **Which unloading interval fits this truck, and what happens next?** The presenter needs to demonstrate a driver request progressing through interpretation, deterministic feasibility checks, a temporary hold and a planner decision. A first-time viewer should understand those outcomes without knowing rule codes, database tables or shipment IDs.

The production workflow and the public sandbox remain distinct. Public demonstrations use fictional classroom data and isolated session state. Visual polish must preserve the distinction between a suggestion, a hold and an approved appointment; it must not imply that WhatsApp delivery or every documented scenario has been verified.

## What the audit found

- The engine put a long shipment-ID selector, timing inputs, diagnostics, source-module paths and the complete rule catalog at similar visual priority. The next useful action was unclear.
- Feasible intervals appeared as table rows. Dock, start time and unloading duration were difficult to compare at a glance, while rejected-rule counts demanded technical interpretation.
- The simulator displayed scenario settings, a processing pipeline, chat, planner controls, engine details and traces together. The presenter had to explain the interface before demonstrating the product.
- Small, low-emphasis labels and repeated explanatory panels competed with the important appointment state. The layout did not clearly establish a current task or a primary action.
- Exception controls were available, but the interface did not give each scenario an equally understandable beginning, outcome and recovery path.

These observations are a heuristic audit of the previous interface. They have not been validated through an independent user study.

## Research translated into decisions

### 1. Expose the core task; disclose detail when requested

NN/g's progressive-disclosure guidance recommends showing the most important choices first and making secondary features easy to discover. It also cautions that excessive disclosure depth can make users lose their place. [Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/)

**Decision:** The engine becomes a workbench: choose a shipment, adjust timing, compare feasible intervals. The complete rule registry, overlapping rejection counts and implementation details move behind clearly labeled secondary views. Critical constraints, selected interval and current booking state stay visible. The simulator's technical explanations are optional rather than a second competing workflow.

### 2. Let people recognize the assignment and action

NN/g recommends visible, recognizable choices and contextual guidance instead of requiring users to recall commands or memorize a tutorial. [Recognition versus recall](https://www.nngroup.com/articles/recognition-and-recall/)

**Decision:** Driver, destination, load type and duration identify a shipment; its ID remains useful metadata. Scenario choices describe recognizable events such as a delay, a dock breakdown or a missing reefer slot. Buttons state the action and its result. The next-step instruction appears beside the work, not in a long introductory explanation.

### 3. Show real progress and preserve control

Visible selection and timely feedback help users understand whether their action registered. Changes caused by time or external events should be explained instead of silently removing information. [Visibility of system status](https://www.nngroup.com/articles/visibility-system-status/)

**Decision:** Selected cards remain visibly selected. A request progresses through distinct suggested, held, awaiting review, approved, expired, rejected or conflict states. A changed interval is explained and refreshed alternatives are offered. Loading feedback names the current operation and prevents accidental duplicate submissions; it does not invent a completion percentage or a successful result.

Carbon distinguishes section-level processing feedback from full-page skeletons and discourages multiple simultaneous loading indicators. [Loading guidance](https://www.carbondesignsystem.com/building-blocks/core/components/loading/guidelines)

### 4. Guide the happy path without concealing branches

Carbon's progress-indicator guidance supports fixed, linear multistep tasks and advises against implying a fixed journey when conditional steps change the process. Its labels emphasize the user's task rather than vague processing language. [Progress indicators](https://www.carbondesignsystem.com/building-blocks/core/components/progress-indicator/guidelines)

**Decision:** The guided simulator's happy path has driver request, feasible slots, planner review and confirmation milestones, derived from returned application state. Uncertain arrival, no-slot and human-review scenarios branch to a clearly labeled coordinator outcome. They do not falsely complete future booking stages. Presentation view emphasizes the current task and hides secondary chrome while keeping Exit and Reset discoverable. Actions that approve or change state remain deliberate user actions.

### 5. Explain AI where it actually contributes

Carbon for AI recommends identifying AI-generated content and beginning with a short in-context explanation, with deeper detail available when needed. It cautions against using AI styling merely as decoration. [Carbon for AI](https://www.carbondesignsystem.com/building-blocks/foundations/carbon-for-ai)

**Decision:** The interface distinguishes live model interpretation from guided interpretation. A concise summary shows the arrival, finish deadline and confidence that were understood. Capacity results are labeled as deterministic engine results. The planner owns approval. An optional explanation reveals rules and trace evidence; it does not present hidden model reasoning or decorate every result as AI-generated.

### 6. Make time and capacity visible without inventing availability

Opendock's setup guidance treats a dock calendar as capacity and distinguishes the last permitted start from the time service must finish. Its dock-schedule documentation also separates calendar display intervals from permitted appointment starts. [Setup guide](https://lp.opendock.com/dock-scheduling-setup-guide), [Dock calendar behavior](https://community.loadsmart.com/hc/en-us/articles/14910162251155--Opendock-Adding-the-Dock-Schedule)

**Decision:** Slot cards show the full unloading interval, dock and duration. A timeline uses actual fixture reservations, outages and physical occupancy, with a readable legend. Recommended intervals are visually distinct from those existing commitments. An interval missing from a limited recommendation list must not be described as unavailable. Conversely, a visually blank region must not imply that a new appointment can start anywhere: feasibility is still determined by the engine's allowed candidates and rules. The primary interaction is an accessible card/button, not unsupported drag-and-drop.

### 7. Use animation to explain state changes

Carbon separates efficient everyday motion from expressive emphasis for important moments. Its motion guidance discourages bouncing, distracting curves and gratuitous movement; its published duration examples include short fades and modest expansion transitions. [Motion guidance](https://v10.carbondesignsystem.com/guidelines/motion/overview/)

**Decision:** Short transitions connect a click with selection, panel disclosure and returned results. Confirmation can receive a brief, restrained emphasis. Motion is triggered by real UI state, never a simulated engine result. The design avoids perpetual decorative animation and uses consistent easing rather than unrelated effects across pages.

W3C explains that nonessential interaction animation should be suppressible, including through the user's reduced-motion preference. [Animation from interactions](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions)

**Decision:** `prefers-reduced-motion` removes nonessential movement. Static text, icons and state styling communicate the same outcome. Stopping animation must not prevent the workflow from completing.

### 8. Make controls and feedback accessible

WCAG's minimum pointer-target criterion is 24 by 24 CSS pixels, with specified exceptions; its enhanced target uses 44 by 44. W3C also explains that short success, progress and error messages should be available to assistive technology without unexpectedly moving focus. [Target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html), [Status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)

**Decision:** Prefer comfortable 44-pixel primary controls, readable task text, visible labels and clear keyboard focus. Status is conveyed with words and icons as well as color. Use a concise live status message for asynchronous work; avoid announcing the whole trace or moving focus on every background update. Responsive layouts preserve all core actions instead of shrinking a desktop dashboard into unreadable text.

## Whole-app consistency

The shared navigation, page headers, controls, status vocabulary, spacing and typography should carry the same hierarchy into the dashboard, dock schedule, shipments, yard, approvals, exceptions and conversations. Each page needs an obvious purpose, contextual actions and a useful empty/error state. Filters and search must change actual displayed data; decorative controls must not imply unsupported functionality.

Presentation view is an alternative view of the same truthful application state. It must preserve the current assignment and outcome, respect reduced motion, remain operable by keyboard and expose a clear way back to the complete workspace. It is not a prerecorded or automatically successful demonstration.

## Implementation and verification checklist

These checks are acceptance targets. Their presence here does not assert that a user study or accessibility audit has passed.

- [ ] A first-time viewer can identify the selected driver, destination and next action without reading technical instructions.
- [ ] Primary timing controls and a useful slot result are visible at a normal laptop size.
- [ ] Changing arrival or finish time recomputes actual engine results; failed validation keeps the entered values and explains recovery.
- [ ] A selected interval is visually clear, and the primary action accurately describes its effect.
- [ ] Timeline commitments and suggestions use actual data, distinguish their meanings and have a readable legend.
- [ ] Suggested, held and confirmed states remain distinguishable in every layout.
- [ ] The guided happy path can be presented without hunting across distant panels.
- [ ] No-slot, uncertain-arrival, contention, outage and expiry scenarios explain the outcome and a useful next action.
- [ ] Live model and guided interpretation remain accurately labeled, including failure and quota fallback.
- [ ] Technical details remain discoverable without dominating the main task.
- [ ] Presentation view has visible Exit and Reset controls and preserves session state.
- [ ] Keyboard-only operation reaches every core action and provides visible focus.
- [ ] Reduced-motion mode preserves meaning and functionality without nonessential movement.
- [ ] Narrow layouts retain readable text and usable controls without page-wide horizontal overflow.
- [ ] Operational permissions, isolated demo persistence and booking validation remain unchanged by the visual redesign.

## Follow-up research

After implementation, run short task-based sessions with an unfamiliar driver/coordinator representative and a presenter. Observe whether each person can find a slot, explain its status, recover from an exception and finish a demonstration without coaching. Record completion, errors and confusion before setting quantitative usability claims. The published guidance above informs the design; it cannot substitute for observing these specific users.
