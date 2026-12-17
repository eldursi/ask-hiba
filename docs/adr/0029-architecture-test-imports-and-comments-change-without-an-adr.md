# ADR-0029 - Architecture test imports and comments change without an ADR

- **Status:** accepted
- **Date:** 2026-12-16
- **Decision:** An edit to an architecture test's import lines or comments needs no ADR when the rule it asserts and the values it checks stay the same.
- **Decided by:** owner

## Context

An architecture test is a test file named `*.architecture.test.ts` in `tests/architecture/`. Each one encodes a rule of the system, such as "the query role grants no DynamoDB transaction" or "every alarm notifies the ops topic". Root rule 9 says these files change only with an ADR, so that nobody weakens a rule to make a failing change pass.

A code audit found 2 kinds of change that this rule blocks without protecting anything. The first kind moves a shared value: when a constant moves to `contracts/`, the test's import line must follow it, although the test asserts the same value. The second kind rewrites a comment: many comments in these files carried history ("used to MEAN", "owner order" with a date), review ids or words the glossary says to avoid. A comment asserts nothing, so rewriting it cannot weaken a rule.

The audit also found architecture tests that were weaker than the rule they name, or that checked 1 fact twice. 3 of them passed with the thing they name removed: the importer DLQ checks ran only on a synth with no sources, the schedule DLQ alarm check found the first SQS alarm of any queue, and the runtime check covered only the query Lambda in RagRetrievalStack.

The cost of an ADR for each import line or comment is a document per mechanical edit, and an ADR log in which the real rule changes are hard to find. The cost of leaving the weak tests is a rule that no test enforces.

## Decision

An edit to an architecture test needs no ADR when it changes only import lines or comments, and the asserted rule and values stay the same. Any change to an assertion still needs an ADR.

This ADR also approves the following changes to assertions, all of which keep or strengthen the rule they test:

- **Importer DLQs** (`wiring`, `stack-ownership`). The importer functions have no `DeadLetterConfig` on a synth with both sources, and RagIngestionStack has exactly 3 queues with sources: `IndexSourceRequests`, `IndexSourceDlq` and `ImportSourceScheduleDlq`.
- **Schedule DLQ alarm** (`sync-alarms`). The check selects the alarm whose queue dimension names `ImportSourceScheduleDlq`.
- **Lambda runtime** (`runtime-upgrade`). Every function in both stacks runs Node.js 24 on the production synth.
- **Value imports from `src/`** (`no-aws-in-core`). The empty exception list and its branch go.
- **1 assertion per fact.** `env-contract` drops the `RETRIEVAL_BACKEND`, `GENERATION_PATH` and `MAX_FRESHNESS_SECONDS` absence checks, which the "env keys equal the contract keys" case already covers; it keeps the `bedrock:Retrieve`, `bedrock:RetrieveAndGenerate` and Rerank grant checks. `sync-machines` drops its `SOURCE_LOCK_SECONDS` check, which `env-contract` keeps. `alarm-names` drops the count of 32, which the exact list implies. `query-api-iam` drops its grounding filter check, which `guardrail-version` pins in full.
- **Query Lambda env check.** `queryLambdaEnvironment` goes from `contracts/query-settings.ts`. Its 2 checks could not fail: the env is built from the settings rows, and every `required` row has a default or is a required field of `QueryResources`. `env-contract` drops the case that called it.
- **Parallel branches** (`sync-machines`). The structure helper walks Map item processors only. No sync machine has a Parallel state, and the test simulator now throws on one.
- **Retired fields.** `query-response-contract` drops `relatedLinkFields` from the contract type.
- **Alarm counts** (`observability`). The "at least 5 alarms" count goes; `alarm-names` pins the exact list. The API Gateway access-log case goes with the access logs.
- **Refusals alarm** (`alarm-names`). The test names `ObservabilityRefusalsAlarm` in place of `ObservabilityRefusalRateAlarm` by owner decision ([D-335](../decision-log.md#d-335)).
- **Budget watcher** (`cost-controls`). The "not configured" cases go with the guard they reached: the construct always sets the expected topic and account. The unrecognised-message case gains the 2 stricter checks of the unit test it replaces: exactly 1 log line, and the reason text.
- **TransactWriteItems** (`query-api-iam`). The check that no stack grants `dynamodb:TransactWriteItems` stays; the 2 `toContain` lines that any grant satisfies go.
- **Import lines.** `query-api` imports `API_PROTECTION_MODES` from `contracts/query-settings.ts`, and `infra/api-protection.ts` no longer re-exports it. `cost-controls` imports `DEFAULT_DAILY_CAP` from `contracts/query-settings.ts`, and `infra/config.ts` no longer re-exports it.

The test audit also removed checks of removed features, duplicate checks and values that another test owns from these architecture tests: `cost-controls`, `env-contract`, `guardrail-version`, `no-aws-in-core`, `query-api`, `stack-ownership`, `sync-alarms`, `sync-cadence`, `sync-machines` and `wiring`. What each test still asserts is unchanged.

This decision does not apply to test names, `expect` calls, synth contexts or helper functions: a change to any of these is a change to an assertion.

We considered amending each owning ADR (ADR-0007, ADR-0008, ADR-0012, ADR-0016, ADR-0018, ADR-0020, ADR-0022, ADR-0025) one by one. We did not choose it because 8 amendments for 1 audit spread 1 decision across 8 files.

Unit tests sit next to the code they test, in `src/`, `ingestion/` and `infra/`. The layering test (`no-aws-in-core.architecture.test.ts`) reads production files only: a test next to `ingestion/core` code may import AWS SDK error classes to build its inputs, while the production code it tests still may not. ESLint applies the same exception.

## Consequences

- A constant can move to `contracts/` in 1 change, with the test's import line, and no ADR.
- A comment in an architecture test follows the writing style like any other comment.
- A reviewer must check that an import-only or comment-only diff to an architecture test changes no assertion. `git diff` shows this directly.
- The importer DLQ, schedule DLQ alarm and runtime checks now fail when the thing they name is removed.
- The Budget watcher no longer checks its own configuration at run time; the construct sets both values.
- We revisit this decision if an import-only or comment-only edit is found to have changed what a test checks.

## Where it lives

| What | Where |
| --- | --- |
| The rule that architecture tests change only with an ADR | Root `AGENTS.md`, rule 9 |
| The architecture tests | `tests/architecture/*.architecture.test.ts` |
| The settings rows and the env writer | `contracts/query-settings.ts`, `toQueryLambdaEnv` |
| The Budget watcher | `infra/lambdas/budget-watcher/index.ts` |
