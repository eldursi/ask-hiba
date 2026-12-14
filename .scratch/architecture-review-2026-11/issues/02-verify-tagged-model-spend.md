# 02 — Verify model spend appears under the project tag

Status: ready-for-human
Blocked by: none
Plan row: R1 (proof)
Spec: ../spec.md

## What to build
With the tagged profile deployed in dev and the `project` cost tag active, run answered queries and confirm in Cost Explorer that Bedrock spend appears under `project=rag-system`, separately for generation, the answerability judge, Guardrails and Titan embeddings (ingestion). Record any line that does not carry the tag; the budget is blind to it.

## Done when
- [ ] Cost Explorer evidence (date, amount, filter) recorded in `docs/decision-log.md`.
- [ ] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded.

## Test seam
Manual.

## Notes
Needs a dev deployment that can answer (a real source synced, or the seed corpus indexed) and tag activation (up to 48 h).

## Comments
