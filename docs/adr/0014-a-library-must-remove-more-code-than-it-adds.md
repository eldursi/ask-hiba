# ADR-0014 - A library must remove more code than it adds, and only the result type is hand-written

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** A library or framework enters the code only when it removes more code than it adds or does work the platform already does, and only the result type and the error unions in the core are hand-written.
- **Decided by:** owner

## Context

Every library adds a dependency that we must review, update and secure. A library earns that cost only when it replaces more code than it brings in, or when it does work the platform already does.

This choice matters in 2 places in our system. The first is error handling. The result type holds either a value or an error, and the error unions are sets of named error shapes, and we keep both in the core of the code. A functional library offers the same idea. However, it brings its own idioms, and it saves less code than it costs.

The second place is orchestration. An agent framework such as LangChain manages loops and tool calls, but our answer path is a fixed sequence with no loop: retrieve (which calls an embedding model), an optional rerank, a rewrite call for a follow-up question, 1 answer call, and a non-answer check call on a grounded answer. Ingestion is a deterministic workflow on Step Functions, which is an AWS service that runs a fixed series of steps. A framework would add packages and remove no code.

## Decision

We add a library or framework when it removes more code than it adds, or when it does work the platform already does, and we ask the owner first. The test applies to every library in the same way, and we ban no framework by name.

We hand-write only the result type and the error unions in the core.

The standard tools are the AWS CDK, TypeScript, ESLint, Vitest, tsx and pnpm. tsx runs the CDK app with no build step. Ingestion calls AWS through the AWS SDK for JavaScript v3 clients, because it runs on Node.js.

Adapters can import AWS SDKs freely. The core and the modules stay light on dependencies.

This decision does not set the model or the answer flow. The answer path has no loop. If a future ADR adds an agentic loop, Strands is the pre-approved framework.

- We considered a functional library. We did not choose it because it adds a dependency and its own idioms to save less code than it costs.
- We considered LangChain. We did not choose it because the answer path is a fixed sequence and the ingestion workflow is deterministic, so it adds packages and removes no code.

## Consequences

- The result type and the error unions are the only hand-written core abstractions, and the team maintains them.
- Each new dependency needs the owner's approval and must pass the same test.
- Agent frameworks stay out of the answer path while it has no loop.
- We revisit this decision if a future ADR reopens an agentic loop, or if a library would remove more code than it adds.

## Where it lives

| What | Where |
| --- | --- |
| `Result` type | `src/core/result/result.ts` |
| Error unions | `src/core/errors/errors.ts` |
| Functional libraries considered | `neverthrow`, `fp-ts` |
| Infrastructure libraries | `aws-cdk-lib`, `constructs` |
| `tsx` runs `infra/app.ts` | `cdk.json` key `app` (`pnpm exec tsx infra/app.ts`) |
| Ask the owner before adding a library | AGENTS.md rule 11 |
| `src/core` and `src/modules` stay light on dependencies | AGENTS.md rule 3 |
| No framework is banned by name | [D-151](../decision-log.md#d-151) |
| Strands is pre-approved if an agentic loop is added | D-142 |
| Ingestion workflow on Step Functions | [ADR-0016](0016-two-stacks-on-s3-vectors.md) |
| Ingestion runs on Node.js | [ADR-0025](0025-ingestion-runs-on-nodejs.md) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Languages and dependencies](../system/dependencies.md): every library we use and why.
