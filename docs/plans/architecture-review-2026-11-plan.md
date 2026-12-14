# Architecture review 2026-11: open rows

**Status:** mostly built. This page keeps only the rows that are still open, with the reason for each.
The ticket `Status:` and `Blocked by` lines in the ticket files (in the repository, not on this site) are
authoritative for progress and order. Built rows are recorded in [the decision log](../decision-log.md).
To build a row, follow `AGENTS.md`, "Workflow for a ticket".

## Owner decisions (2026-11-18): inputs, not open questions

| # | Decision | Consequence |
|---|---|---|
| OD1 | Data stays in the EU. Storage in eu-west-1; `eu.` inference profiles are acceptable. | Non-EU profiles are refused. Frankfurt (eu-central-1) services count as EU. |
| OD2 | No IP allowlist and no API authentication for now. Users reach the API through the company Backstage backend. The public, unauthenticated API is an accepted risk (re-confirmed 2026-11-18 and 2026-11-27, [D-198](../decision-log.md#d-198)). | ADR-0019. The cost cap and throttles are the brakes. |
| OD3 | A stale sync answers and warns; it never refuses every question. | [D-75](../decision-log.md#d-75). |
| OD4 | Models are configuration. | [D-45](../decision-log.md#d-45). |
| OD5 | Cost is very important. | Cost-reducing options win ties. |
| OD6 | Prefer AWS managed services where OD1 allows. | Shapes R14. |
| OD7 | Stay on Knowledge Base + S3 Vectors because it is cheaper. | R14 measures retrieval levers instead of a new engine. |
| OD8 | Batch updates are enough (twice a day, D-137); no webhooks. GitLab is gitlab.com. | Change-only polling. |
| OD9 | Simplicity: remove anything without a user or without measured value. | R26. |

## Open rows

Order: R15; R27 (ticket 00f) last.

| ID | Change | Done when | Ticket |
|---|---|---|---|
| R1 (proof) | Model spend carries the `project=rag-system` tag. The tagged profile is built ([D-107](../decision-log.md#d-107)); only the bill evidence is open. | Cost Explorer shows Bedrock spend under `project=rag-system` after a dev query. | 02 |
| R15 (threshold) | Calibrate the grounding threshold (0.6 in dev and production, provisional). The guardrail filters are built ([D-125](../decision-log.md#d-125)). | Threshold set from the company evaluation set (D-226). | none |
| R27 (00f) | A verified dev deploy in a new account from a fresh clone. | Fresh clone, toolchain check PASS, pre-deploy checks PASS, dev deploy, documented quick check result. | 00f |

## Open questions (owner)
- How many GitLab projects, Confluence spaces and documents? (gitlab.com allows 2,000 requests a minute per user.)
- Is the `project` cost tag active in the company account? It is active in dev. (ticket 63)
