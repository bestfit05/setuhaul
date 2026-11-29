# SetuHaul documentation

SetuHaul is a multilingual driver-exception and dock-booking service. A driver reports a delay on WhatsApp in English, Hindi or Hinglish. The service offers only dock times that pass every warehouse rule, and a planner approves the change. When no time is safe, a coordinator gets the complete case.

**Live app:** https://setuhaul-ops.vercel.app. Start with **Demo studio**: a guided, one-minute walkthrough.

## Read in this order

| # | Document | What it answers | For |
|---|---|---|---|
| 01 | [Problem discovery](01-problem-discovery.md) | What goes wrong today, the data audit, the alternatives we weighed | Everyone |
| 02 | [Product requirements (PRD)](02-prd.md) | Personas, functional and non-functional requirements, and their status | Product, engineering, QA |
| 03 | [Solution](03-solution.md) | The idea, how it fixes each problem, what each person experiences | Business, judges, new joiners |
| 04 | [Implementation: high-level design](04-implementation.md) | Architecture and flow diagrams, the lifecycle, double-booking protection, rules, scenarios | Engineers, reviewers |

## Appendix

| | Document |
|---|---|
| A1 | [User journeys and operations guide](appendix/A1-journeys-and-operations.md) (status words, SOPs, example conversations) |
| A2 | [Technical reference](appendix/A2-technical-reference.md) (trust boundaries, state machines, transactions, clocks) |
| A3 | [Runbook](appendix/A3-runbook.md) (setup, deployment, cost controls, backup and rollback) |
| A4 | [Verification and client readout](appendix/A4-verification-and-readout.md) (scenario catalogue, test results, integrity proof, decision register) |
| A5 | [UX design](appendix/A5-ux-design.md) and [A8 UX research](appendix/A8-ux-research.md) |
| A6 | [Architecture notes](appendix/A6-architecture-notes.md) (module boundaries, extension guidance) |
| A7 | [Scenario coverage](appendix/A7-scenario-coverage.md) (traceability to the user stories) |
| — | [Evidence](appendix/evidence/): live AI evaluation runs, test report, data-audit SQL |

## For engineers

- Code map: [`web/src/README.md`](../web/src/README.md)
- App setup: [`web/README.md`](../web/README.md)
- Engine guide: [`web/src/engine/README.md`](../web/src/engine/README.md)
