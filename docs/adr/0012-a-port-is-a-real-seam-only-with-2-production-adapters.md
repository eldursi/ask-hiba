# ADR-0012: A port is a real seam only with 2 production adapters

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** A boundary port has 1 production adapter and 1 fake, and a port is a real seam only with 2 or more production adapters.
- **Decided by:** Hiba Eldursi

## Context

In order to keep AWS and SaaS products, which are services hosted outside our system, out of the core and the modules of the query code (the folders that hold the business logic), we put each one behind a port, an interface that hides an outside system.

An adapter connects a port to that system. A fake is a stand-in used in tests, and it never counts as a production adapter. A seam is a place where one implementation can be replaced by another.

A port has no AWS types, so the core stays testable. That gives us 2 separate concerns: keeping AWS out of the core, and real substitution in production.

A fake looks like a second adapter. Answer generation, the step that asks a model on Bedrock, the AWS service for AI models, for the answer through its Converse API, the call that sends a prompt and returns the reply, shows this: it has 1 production adapter, the Converse adapter, and 1 fake, which together only look like a seam with 2 adapters. If a test counts the fake, the architecture claims a substitution point that production code does not have, and a reader plans a substitution that no production code supports. The cost is a wrong picture of the architecture: the test passes, and the code claims flexibility it does not have.

## Decision

We apply 2 separate checks.

1. Every dependency of the core or the modules on AWS or a SaaS product sits behind an interface with no AWS types, which we call a boundary port. The port has exactly 1 production adapter and 1 fake. This keeps AWS out of the core and keeps the code testable.
2. A port is a real seam only if it has 2 or more production adapters. A fake never counts. In the query code, no port is a real seam.

The query code has 8 boundary ports, listed in the table at the end, and each hides DynamoDB (the AWS database), Bedrock or CloudWatch (the AWS monitoring service). Answer generation has 1 production adapter, and a second model service is a new adapter behind it. None of these ports is a real seam today: the interface and the fake stay, and they are not places to substitute another system.

An EventBridge Pipe, the AWS service that connects an event source to a target, sends the feedback email, so the query code needs no SNS port.

An architecture test checks the rule. Every interface that declares a method must have a fake, and the test derives the port and fake lists from the folders. The Converse adapter and its fake share a test suite, so the fake returns the same shape of unchecked answer, one that has not yet passed the Answer policy, the single check before an answer is released, as the real adapter returns.

We considered a rule that counts a fake as a second adapter. We did not choose it because it merges the boundary concern with the seam concern, and it reports seams that production code does not have.

## Consequences

- A fake never makes a port a real seam, so the test does not report false seams.
- Every boundary port needs 1 production adapter and 1 fake, and the architecture test fails when a fake is missing.
- In the query code, no port is a real seam, so no port offers a way to substitute another system in production. A second production adapter turns a boundary port into a real seam.
- Ingestion has a real seam for sources: the GitLab and Confluence adapters are 2 production adapters behind the one scope engine, the code that imports a single project or space. The engine uses 2 S3 adapters, the corpus store, which holds the documents, and the state store, which holds the state file of each project or space.
- We revisit this decision if the test cannot tell a fake from a production adapter, or if a port gains 2 production adapters and needs its own check.

## Where it lives

| What | Where |
| --- | --- |
| Query code core and modules | `src/core`, `src/modules` |
| Boundary ports | `src/modules/interfaces`: `AnswerGeneration`, `CostGuard`, `AuditLog`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `Feedback`, `ConversationStore` |
| Production adapter of `AnswerGeneration` | `ConverseGeneration` |
| Fakes | `src/implementations/fake` |
| Test that checks the rule | `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Test of `ConverseGeneration` and its fake | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |
| Ingestion folders | `ingestion/core`, `ingestion/sources`, `ingestion/aws`, `ingestion/handlers`; language in [ADR-0025](0025-ingestion-runs-on-nodejs.md) |
| Scope adapters | `GitLabScopeAdapter` in `ingestion/core/gitlab-scope-adapter.ts`, `ConfluenceScopeAdapter` in `ingestion/core/confluence-scope-adapter.ts` |
| Scope engine | `runScope` in `ingestion/core/scope-run.ts` |
| S3 adapters of the engine | `CorpusStore` in `ingestion/aws/corpus-store.ts`, `StateStore` in `ingestion/aws/state-store.ts` |
