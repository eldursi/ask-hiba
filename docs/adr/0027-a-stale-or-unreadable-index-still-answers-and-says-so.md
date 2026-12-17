# ADR-0027: A stale or unreadable index still answers and says so

- **Status:** accepted
- **Date:** 2026-12-15
- **Decision:** A stale or unreadable index still answers, and every answer reports the age of the index.
- **Decided by:** Hiba Eldursi

## Context

Before the system answers, it can read the index status: the time of each source's last complete sync, which we call the Last complete sync. The default for a check like this is to refuse when the check cannot say that the index is fresh.

That default breaks in 2 ways. A source can fail to sync for hours, so the index is stale while its content is still useful. The status read can also fail, for example because DynamoDB, the database that holds the sync state, returns an error. A refusal in either case stops every answer for every employee because of a single failing component.

The cost is an outage of the whole service for a problem that the reader can judge once the answer tells the index age. A sync started by hand updates the index in minutes. Because the corpus is employee-readable, an old page in an answer exposes nothing new. When every answer must stop, we set the Spend stop, an item in DynamoDB that makes every question return HTTP 429 until a person clears it.

## Decision

The status read never blocks an answer. If DynamoDB returns an error, or does not return the status of some sources, the answer reports an unknown index age, and the audit log entry for that answer keeps the full error. A stale, unknown or unreadable Last complete sync does not refuse.

Every answer and refusal carries 3 facts about the index:

- The update time is the oldest of the times at which the last complete syncs of the sources read their content, taken when the answer is built. It is unknown when any source has no readable record or the status read fails.
- The index counts as stale when the update time is unknown or older than the warning age, which is configurable (the setting is in the table below).
- The index counts as partial when the last sync of a source recorded, in the DynamoDB sync state, that it could not update some items. A failed status read reports it as not partial.

The chat inside Backstage shows the index age to the reader. The raw read failure never reaches the response.

We considered refusing every answer while the index is stale or unreadable. We did not choose it because a failing read or a failed sync would then stop the service for everyone.

## Consequences

- A reader can get an answer from an old index. The response and the chat tell them how old it is.
- A failed status read looks like a stale index to the reader, and only the audit record shows the failure.
- Withdrawn text can stay citable until the next complete sync, so, when we withdraw a page, we start a sync by hand to remove it from the index.
- We revisit this decision if answers must stop when the index is too old.

## Where it lives

| What | Where |
| --- | --- |
| Freshness field on every answer and refusal; update time, stale and partial | `index: { updatedAt, stale, partial }`; `updatedAt` is `null` when unknown; `contracts/query-response.contract.json` (`indexFields`) |
| Warning age | `indexWarnAfterHours`, default 48 |
| Status read that never blocks | `FreshnessCheck.readIndex`, `src/implementations/dynamo/dynamo-freshness-check.ts` |
| Raw failure in the audit record | `indexReadError` |
| Tests | `tests/architecture/query-response-contract.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts` |
| Decision entries | [D-75](../decision-log.md#d-75), [D-313](../decision-log.md#d-313) |
