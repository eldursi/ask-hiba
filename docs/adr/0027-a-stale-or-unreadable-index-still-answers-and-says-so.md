# ADR-0027 - A stale or unreadable index still answers and says so

- **Status:** accepted
- **Date:** 2026-12-15
- **Decision:** The index status read never stops an answer: every answer and refusal carries the age of the index, and a failed status read reports an unknown age.
- **Decided by:** owner

## Context

Before the system answers, it can read the index status: the time of each source's last complete sync, which we call the Last complete sync. The default for a check like this is to refuse when the check cannot say that the index is fresh.

That default breaks in 2 ways. A source can fail to sync for hours, so the index is stale while its content is still useful. The status read can also fail, for example because DynamoDB returns an error. A refusal in either case stops every answer for every employee because of 1 failing component.

The cost is an outage of the whole service for a problem that the reader can judge once the answer tells the index age. A sync started by hand updates the index in minutes. The corpus is employee-readable, so an old page in an answer exposes nothing new. When every answer must stop, the Spend stop does that.

## Decision

The status read never blocks an answer. A DynamoDB error or unprocessed source keys report an unknown index age and keep the raw failure in the audit record as `indexReadError`. A stale, unknown or unreadable Last complete sync does not refuse.

Every answer and refusal carries an `index` field with 3 values:

- `updatedAt` is the oldest Last complete sync capture time across the sources, or `null` when any source has no readable record or the status read fails.
- `stale` is true when `updatedAt` is `null` or older than `indexWarnAfterHours` (default 48).
- `partial` is true when a source recorded items it could not update. A failed status read reports `partial: false`.

The chat shows the index age to the reader. The raw read failure never reaches the response.

We considered refusing every answer while the index is stale or unreadable. We did not choose it because 1 failing read or 1 failed sync would then stop the service for everyone.

## Consequences

- A reader can get an answer from an old index. The `index` field and the chat tell them how old it is.
- A failed status read looks like a stale index to the reader, and only the audit record shows the failure.
- Withdrawn text can stay citable until the next complete sync, so the withdrawal procedure starts a sync by hand.
- We revisit this decision if the owner needs answers to stop when the index is too old.

## Where it lives

| What | Where |
| --- | --- |
| Freshness field on every answer and refusal | `index: { updatedAt, stale, partial }`; `contracts/query-response.contract.json` (`indexFields`) |
| Warning age | `indexWarnAfterHours`, default 48 |
| Status read that never blocks | `FreshnessCheck.readIndex`, `src/implementations/dynamo/dynamo-freshness-check.ts` |
| Raw failure in the audit record | `indexReadError` |
| Tests | `tests/architecture/query-response-contract.architecture.test.ts`, `tests/architecture/sync-cadence.architecture.test.ts` |
| Decision entries | [D-75](../decision-log.md#d-75), [D-313](../decision-log.md#d-313) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Chat messages](../system/chat-messages.md#warnings-and-the-age-line): the age line and the warnings the reader sees.
- [Alarms](../RUNBOOK.md): the freshness alarm.
