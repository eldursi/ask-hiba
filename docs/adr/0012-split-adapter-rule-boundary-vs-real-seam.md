# ADR-0012 - A port has 1 production adapter and 1 fake; a real seam needs 2 production adapters

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** Every AWS or SaaS dependency of the core and the modules of the query code sits behind a boundary port with exactly 1 production adapter and 1 fake, and a port counts as a real seam only when it has 2 or more production adapters.
- **Decided by:** owner

## Context

A port is a code interface that hides 1 outside system. An adapter connects a port to that system. A fake is a test double, not a production adapter. A seam is a place where 1 implementation can be replaced by another.

We keep AWS and SaaS products out of the core and the modules of the query code. Each such dependency sits behind a port with no AWS types, so the core stays testable. 2 separate concerns follow from that: keeping AWS out of the core, and real substitution in production.

A fake looks like a second adapter. Answer generation shows this: it has 1 production adapter, the Converse adapter, and 1 fake. That is "1 real adapter plus a fake", which only looks like a seam. If a test counts the fake, the architecture claims a substitution point that production code does not have, and a reader plans a substitution that no production code supports.

The cost is a wrong picture of the architecture. The test passes, and the code claims flexibility it does not have.

## Decision

We apply 2 separate checks.

1. Boundary port: every dependency of the core or the modules on AWS or a SaaS product sits behind an interface with no AWS types. The port has exactly 1 production adapter and 1 fake. This keeps AWS out of the core and keeps the code testable.
2. Real seam: a port is a real seam only if it has 2 or more production adapters. A fake never counts. In the query code, no port is a real seam.

The query code has 8 boundary ports, listed in the table at the end, and each hides DynamoDB, Bedrock or CloudWatch. Answer generation has 1 production adapter, and a second engine is a new adapter behind it. The seams of these ports are hypothetical: the interface and the fake stay, and they are not substitution points. An EventBridge Pipe sends the feedback email, so no SNS port exists.

An architecture test pins the rule. Every interface that declares a method must have a fake, and the test derives the port and fake lists from the folders. The Converse adapter and its fake share 1 test suite, so the fake keeps the real draft shape.

We considered 1 rule that counts a fake as a second adapter. We did not choose it because it merges the boundary concern with the seam concern, and it reports seams that production code does not have.

## Consequences

- A fake never makes a port a real seam, so the test does not report false seams.
- Every boundary port needs 1 production adapter and 1 fake, and the architecture test fails when a fake is missing.
- In the query code, no port is a real seam, so no port promises substitution in production. A second production adapter turns a boundary port into a real seam.
- Ingestion has a real seam for sources. Ingestion is TypeScript, and GitLab and Confluence are 2 production adapters on 1 engine, which runs the import of 1 project or space. The engine's S3 adapters are the corpus store and the state store.
- We revisit this decision if the test cannot tell a fake from a production adapter, or if a port gains 2 production adapters and needs its own check.

## Where it lives

| What | Where |
| --- | --- |
| Query code core and modules | `src/core`, `src/modules` |
| Boundary ports | `src/modules/interfaces`: `AnswerGeneration`, `CostGuard`, `AuditLog`, `FreshnessCheck`, `Grounding`, `NonAnswerCheck`, `Feedback`, `ConversationStore` |
| Production adapter of `AnswerGeneration` | `ConverseGeneration` |
| Fakes | `src/implementations/fake` |
| Test that pins the rule | `tests/architecture/interface-fake-coverage.architecture.test.ts` |
| Test of `ConverseGeneration` and its fake | `src/implementations/bedrock/answer-generation-fake-contract.test.ts` |
| Ingestion folders | `ingestion/core`, `ingestion/sources`, `ingestion/aws`, `ingestion/handlers`; language in [ADR-0025](0025-ingestion-runs-on-nodejs.md) |
| Scope adapters | `GitLabScopeAdapter` in `ingestion/core/gitlab-scope-adapter.ts`, `ConfluenceScopeAdapter` in `ingestion/core/confluence-scope-adapter.ts` |
| Scope engine | `runScope` in `ingestion/core/scope-run.ts` |
| S3 adapters of the engine | `CorpusStore` in `ingestion/aws/corpus-store.ts`, `StateStore` in `ingestion/aws/state-store.ts` |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Interfaces and implementations](../system/architecture.md#interfaces-and-implementations): the ports, adapters and fakes in the code.
- [When you change something](../when-you-change-something.md): where to add an implementation.
