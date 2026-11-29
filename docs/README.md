# SetuHaul documentation

SetuHaul is a multilingual driver-exception and dock-booking service. A driver reports a delay on WhatsApp in English, Hindi or Hinglish. The service offers only dock times that pass every warehouse rule, a planner approves the change, and when nothing is safe a coordinator gets the complete case.

**Live app:** https://setuhaul-ops.vercel.app. Start with **Demo studio**.

## The two documents

| # | Document | What's inside |
|---|---|---|
| **01** | [**BRD: Problem discovery & solution**](01-BRD-problem-discovery-and-solution.md) | Business context and scale · as-is process · four failure modes and root causes · 12-point data audit · objectives and KPIs · personas and scope · business requirements and rules · **scenario catalogue** (core, understanding, rules, contention, no-safe-answer, reliability, security) · the solution and where AI is and isn't used · **AI costing** (measured tokens, per-exception and monthly cost by model, levers, controls) · alternatives · risks · roadmap · glossary |
| **02** | [**Implementation**](02-implementation.md) | **User flow at data level** (every table read and written, step by step) · high-level design · tech stack · **AI integration** (tools, loop, guardrails, fallback, cost gate) · **core engine** (pipeline, F1–F11, commit-time safety, where AI touches it) · **database design** (ER diagram, tables, constraints, migrations) · reliability and security · **deployment** · testing |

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
