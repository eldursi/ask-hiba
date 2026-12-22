# ADR-0014: A library must remove more code than it adds

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** A library enters the code only when it removes more code than it adds, or does work the platform already does.
- **Decided by:** owner

## Context

In order to limit the dependencies that we must review, update and secure, we add a library only when it replaces more code than it brings in, or when it does work the platform already does.

For error handling, the core, the part of the code that imports no AWS SDK, keeps a result type, which holds either a value or an error, and error unions, which are sets of named error shapes. A functional library offers the same idea. However, it brings its own idioms, and it saves less code than it costs.

For orchestration, an agentic loop is one in which a model chooses its next step and calls tools until it finishes. An agent framework such as LangChain manages such loops, but our answer path is a fixed sequence with no loop. For each question the query Lambda, the function that answers questions, retrieves (which calls an embedding model), optionally reranks, makes 1 answer call, and makes a non-answer check call on a grounded answer. For a follow-up question it first rewrites the question as a standalone question, before it retrieves.

Ingestion is a deterministic workflow on Step Functions, which is an AWS service that runs a fixed series of steps. A framework would add packages and remove no code.

## Decision

We add a library or framework when it removes more code than it adds, or when it does work the platform already does, and we ask the owner first. The test applies to every library in the same way, and we ban no framework by name.

We hand-write only the result type and the error unions in the core.

The standard tools are the AWS CDK, which defines the infrastructure in code; TypeScript, the language; Biome, which formats and lints the code (replacing ESLint and its React/accessibility plugins with 1 binary, plus a GritQL plugin rule banning function declarations); `cfn-lint`, which validates synthesized CloudFormation templates against `eu-west-1`; Vitest, which runs the tests; tsx, a TypeScript runner that runs the CDK app with no build step; and pnpm, which installs the packages. Ingestion calls AWS through the AWS SDK for JavaScript v3 clients, because it runs on Node.js.

Adapters, the code that connects to AWS services, import the AWS SDKs they need. The modules, the code in `src/modules` that holds the application, import none, and so does the core.

This decision does not set the model or the answer flow. The answer path has no loop. If a future ADR adds an agentic loop, Strands, an agent framework from AWS, is the pre-approved framework.

- We considered a functional library. We did not choose it because it adds a dependency and its own idioms to save less code than it costs.
- We considered LangChain. We did not choose it because the answer path is a fixed sequence and the ingestion workflow is deterministic, so it adds packages and removes no code.

## Consequences

- The result type and the error unions are the only hand-written core abstractions, and the team maintains them.
- Each new dependency needs the owner's approval before we add it and must pass the same test.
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
| Ask the owner first before adding a library | AGENTS.md rule 11 |
| `src/core` and `src/modules` stay light on dependencies | AGENTS.md rule 3 |
| Ingestion workflow on Step Functions | [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
| Ingestion runs on Node.js | [ADR-0025](0025-ingestion-runs-on-nodejs.md) |
