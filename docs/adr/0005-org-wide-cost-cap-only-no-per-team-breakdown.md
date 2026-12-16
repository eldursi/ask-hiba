# ADR-0005 - Cost control is org-wide only, with no per-team breakdown

- **Status:** accepted
- **Date:** 2026-06-22
- **Decision:** Cost control covers this project as a whole: 1 shared daily question cap and 1 Spend stop, with no per-team quotas, counters or cost attribution.
- **Decided by:** owner

## Context

The system answers questions for everyone with access to the internal tool, and its cost comes from model calls, so we need a limit on how much it spends.

A per-team limit looks like the natural answer: each team gets a quota or a share of the budget, and every question is attributed to a team. That design needs a mapping from each user to a team, a counter for each team and a way to split the bill. It also needs reserve-and-reconcile logic, which holds an estimated cost for each request and corrects it when the real cost is known, and per-team inference profiles, which are Bedrock model endpoints with their own cost tracking.

The risk the limit covers is the whole system running away, for example because of a bug or abuse. It is not the risk that 1 team starves another. The per-team design adds code, state and configuration for a risk we do not have.

## Decision

Cost control is org-wide only. In this decision "org-wide" means this project, not the whole AWS account: the budgets filter on the project's cost tag.

- 1 shared daily question cap and 1 Spend stop govern spend. The mechanism is in ADR-0007.
- The system has no per-team quotas, counters, budget splits or cost attribution.
- The system has no mapping from a user to a team.

`CostGuard` has 1 call, `authorizeAnswer()`. It checks the Spend stop and adds 1 to the org-wide daily count. The API reads no client request key. Each request gets a trace id, which is the API Gateway request id or a generated UUID, and the audit record carries it.

We considered per-team reserve-and-reconcile and per-team inference profiles. We did not choose them because the cap defends against the whole system running away, not against 1 team starving another, and the extra machinery does not serve that purpose.

## Consequences

The system cannot break down cost by team, and 1 team can use the whole daily cap. The cap does not prevent that. The cost guard also stays small, with 1 call and 1 shared counter.

We revisit this decision if the owner needs cost reported or limited per team.

## Where it lives

| What | Where |
| --- | --- |
| Cost tag the budgets filter on | `user:project$rag-system` |
| Cost guard and its only call | `CostGuard`, `authorizeAnswer()` |
| How the daily cap and the Spend stop work | ADR-0007 |
