# ADR-0012 - A port has 1 production adapter and 1 fake; a real seam needs 2 production adapters

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every AWS or SaaS dependency of `src/core` and `src/modules` sits behind a boundary port with exactly 1 production adapter and 1 fake, and a port counts as a real seam only when it has 2 or more production adapters.
- **Decided by:** owner

## Context

A port is a code interface that hides 1 outside system. An adapter connects a port to that system. A fake is a test
double, not a production adapter. A seam is a place where 1 implementation can be replaced by another.

We keep AWS and SaaS products out of the core and the modules of the query code. Each such dependency sits behind a port
with no AWS types, so the core stays testable. Two separate concerns follow from that: keeping AWS out of the core, and
real substitution in production.

A fake looks like a second adapter. Answer generation shows this: it has 1 production adapter, the Converse adapter, and
1 fake. That is "1 real adapter plus a fake", which only looks like a seam. If a test counts the fake, the architecture
claims a substitution point that production code does not have, and a reader plans a substitution that no production
code supports.

The cost is a wrong picture of the architecture. The test passes, and the code claims flexibility it does not have.

## Decision

We apply 2 separate checks.

1. Boundary port: every dependency of the core or the modules on AWS or a SaaS product sits behind an interface
   with no AWS types. The port has exactly 1 production adapter and 1 fake. This keeps AWS out of the core and keeps the
   code testable.
2. Real seam: a port is a real seam only if it has 2 or more production adapters. A fake never counts.
   In `src/`, no port is a real seam.

8 ports are boundary ports (listed at the end): answer generation, cost guard, audit log, freshness check, grounding, non-answer check,
feedback and conversation store. Each hides DynamoDB, Bedrock or CloudWatch. Answer generation has 1 production
adapter, and a second engine is a new adapter behind it. The seams of these ports are hypothetical: the interface and
the fake stay, and they are not substitution points. An EventBridge Pipe sends the feedback email, so no SNS port
exists.

Ingestion is TypeScript ([ADR-0025](0025-ingestion-runs-on-nodejs.md)). GitLab and
Confluence are 2 scope adapters on 1 engine, which runs the scope. The engine's S3 adapters are the corpus store and
the state store. The ingestion code lives in 4 folders: `ingestion/core`, `ingestion/sources`, `ingestion/aws` and `ingestion/handlers`.

An architecture test pins the rule. Every interface in `src/modules/interfaces` that declares a method must have a fake, and
the test derives the port and fake lists from the folders. The Converse adapter and its fake share 1 suite, so the fake
keeps the real Draft shape.

We considered 1 rule that counts a fake as a second adapter. We did not choose it because it merges the boundary
concern with the seam concern, and it reports seams that production code does not have.

## Consequences

A fake never makes a port a real seam, so the fitness test does not report false seams. Every boundary port needs 1
production adapter and 1 fake, and the architecture test fails when a fake is missing.

In `src/`, no port is a real seam, so no port promises substitution in production. A second production adapter turns a
boundary port into a real seam. Ingestion has this for sources: the scope adapter port has 2 production adapters, GitLab and Confluence, on 1 engine.

We revisit this decision if the fitness test cannot tell a fake from a production adapter, or if a port gains 2
production adapters and needs its own check.

## Where it lives

| What | Where |
| --- | --- |
| Boundary ports | `src/modules/interfaces`: `AnswerGeneration`, `CostGuard`, `AuditLog`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `Feedback`, `ConversationStore` |
| Production adapter of `AnswerGeneration` | `ConverseGeneration` |
| Fakes | `src/implementations/fake` |
| Test that pins the rule | `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Suite shared by `ConverseGeneration` and `FakeAnswerGeneration` | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |
| Scope adapters | `GitLabScopeAdapter` in `ingestion/core/gitlab-scope-adapter.ts`, `ConfluenceScopeAdapter` in `ingestion/core/confluence-scope-adapter.ts` |
| Scope engine | `runScope` in `ingestion/core/scope-run.ts` |
| S3 adapters of the engine | `CorpusStore` in `ingestion/aws/corpus-store.ts`, `StateStore` in `ingestion/aws/state-store.ts` |
