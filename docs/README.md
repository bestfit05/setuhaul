# SetuHaul documentation

SetuHaul is a multilingual driver-exception and dock-booking service. A driver reports a delay on WhatsApp in English, Hindi or Hinglish. The service offers only dock times that pass every warehouse rule, a planner approves the change, and when nothing is safe a coordinator gets the complete case.

**Live app:** https://setuhaul-ops.vercel.app. Start with **Demo studio**.

## The two documents

| # | Document | What's inside |
|---|---|---|
| **01** | [**BRD: Problem discovery & solution**](01-BRD-problem-discovery-and-solution.md) | Summary and proof · context · four failures and the 12-point data audit (top issue: bookings overrunning their slot) · users and scope · requirements R1–R14 · business rules and how competing requests are ordered · solution and where AI is / isn't used · **AI costing** · key scenarios · risks, status, next steps |
| **02** | [**Implementation**](02-implementation.md) | **User flow at data level** · high-level design and the shared board model · tech stack · **AI integration** (tools, guardrails, cost gate) · **core engine** (F1–F11, commit-time safety, multi-day calendar) · **database design** (conformance with the supplied package, added tables, integrity, data sets) · reliability and security · deployment · testing |

## Appendix (source material and evidence)

| | Document |
|---|---|
| A0 | [Problem discovery notes](appendix/A0-problem-discovery-notes.md) · [PRD with FR/NFR tables](appendix/A0-prd.md) |
| A1 | [User journeys and operations guide](appendix/A1-journeys-and-operations.md) |
| A2 | [Technical reference](appendix/A2-technical-reference.md) |
| A3 | [Runbook: setup, deployment, cost controls, rollback](appendix/A3-runbook.md) |
| A4 | [Verification: full scenario catalogue, test results, integrity proof, decision register](appendix/A4-verification-and-readout.md) |
| A5 | [UX design](appendix/A5-ux-design.md) · [A8 UX research](appendix/A8-ux-research.md) |
| A6 | [Architecture notes](appendix/A6-architecture-notes.md) |
| A7 | [Scenario coverage against the user stories](appendix/A7-scenario-coverage.md) |
| — | [Evidence](appendix/evidence/): live AI evaluation runs, test report, data-audit SQL |

## For engineers

- Code map: [`web/src/README.md`](../web/src/README.md)
- App setup: [`web/README.md`](../web/README.md)
- Pitch deck: [`presentation/`](../presentation/README.md)
