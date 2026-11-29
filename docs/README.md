# SetuHaul documentation

**Live app:** https://setuhaul-ops.vercel.app (start with **Demo studio**)

## Main documents

| # | Document | Read it for |
|---|---|---|
| **01** | [**PRD: Product Requirements Document**](01-PRD.md) | **Problem** (on one page, plus the data audit) → **requirements** and business rules → **solution** and user journeys → how safety is guaranteed → AI costing → **scenarios** (all 36) → success measures, risks, roadmap |
| **02** | [**Implementation**](02-Implementation.md) | Architecture · data-level user flow · state machines · code structure · AI integration · rule engine · concurrency · multi-day planning · database design · deployment · testing |

Also see the [pitch deck (PDF)](../presentation/SetuHaul-deck.pdf) and the [scenario video](../submission/setuhaul-scenarios.mp4).

## Appendix

Source material and evidence behind the two main documents.

| | Document | Contents |
|---|---|---|
| A0 | [Problem discovery notes](appendix/A0-problem-discovery-notes.md) | Facts, assumptions, unknowns; the 12-point data audit with a query for each finding |
| A0 | [Detailed requirements](appendix/A0-prd.md) | FR-01…FR-14 and NFR-01…NFR-08 |
| A1 | [User journeys and operations guide](appendix/A1-journeys-and-operations.md) | Step-by-step guides for each role |
| A2 | [Technical reference](appendix/A2-technical-reference.md) | State machines, integrity, clocks, APIs |
| A3 | [Runbook](appendix/A3-runbook.md) | Setup, deployment, cost controls, rollback |
| A4 | [Verification and readout](appendix/A4-verification-and-readout.md) | Scenario-to-test evidence, integrity proof, live AI evaluation, **decision register (D1–D16)**, **client readout** |
| A5 | [UX design](appendix/A5-ux-design.md) · [A8 UX research](appendix/A8-ux-research.md) | Design decisions and research notes |
| A6 | [Architecture notes](appendix/A6-architecture-notes.md) | Background architecture decisions |
| A7 | [Scenario coverage](appendix/A7-scenario-coverage.md) | Scenarios mapped to user stories |
| — | [Evidence](appendix/evidence/) | AI evaluation runs, test report, integrity run, data-audit SQL |

## For engineers

- Code map: [`web/src/README.md`](../web/src/README.md)
- App setup: [`web/README.md`](../web/README.md)
- One-command local run: `./run.sh` from the repository root
