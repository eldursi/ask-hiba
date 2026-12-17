# Architecture decision records

An architecture decision record (ADR) states 1 rule of the system and the reasoning behind it. This page lists the ADRs by theme, with the rule each one sets. We write a new ADR from the [template](template.md) and the rules in the [writing style](../writing-style.md).

The numbers have gaps because a number is never reused: when we merge or retire an ADR, its number stays unused.

## Cost

This theme holds the rule that limits what HIBA spends.

- [ADR-0007](0007-one-org-wide-daily-cap-spend-stop-and-budgets.md): 1 org-wide daily question cap, a Spend stop and budgets on the project cost tag control cost, with no per-team cost logic.

## Answering

This theme holds the rules on what an answer must pass and what it reports.

- [ADR-0008](0008-grounding-check-and-refusal.md): every answer passes 1 grounding check, and a refusal is a normal reply.
- [ADR-0027](0027-a-stale-or-unreadable-index-still-answers-and-says-so.md): a stale or unreadable index still answers and says so.

## Ingestion

This theme holds the rules on what we import and how the import runs.

- [ADR-0010](0010-index-only-employee-readable-corpus.md): we index only content that every employee may read, and there is no document-level access control.
- [ADR-0021](0021-semantic-chunking-on-both-kb-data-sources.md): both Knowledge Base data sources use semantic chunking.
- [ADR-0022](0022-queue-driven-ingestion-after-each-source-import.md): each source import ends with a queued index request.
- [ADR-0025](0025-ingestion-runs-on-nodejs.md): ingestion runs on Node.js.
- [ADR-0026](0026-ingestion-state-one-file-per-scope.md): ingestion keeps the state of each project or space in 1 file.

## Infrastructure and access

This theme holds the rules on the stacks, the stores and who can call the API.

- [ADR-0016](0016-two-stacks-on-s3-vectors.md): the system is 2 stacks, ingestion and retrieval, around a Knowledge Base on our own S3 vector bucket.
- [ADR-0020](0020-api-protection-none-or-secret-header.md): the API is public by default, and a shared secret header can protect it.
- [ADR-0024](0024-three-dynamodb-tables.md): the application keeps its data in 3 DynamoDB tables.
- [ADR-0028](0028-every-knowledge-base-is-a-native-cloudformation-resource.md): every Knowledge Base is a native CloudFormation resource.

## Code rules

This theme holds the rules on how we write and test the code.

- [ADR-0011](0011-aws-claims-require-implementation-verification.md): an AWS claim needs live evidence before code relies on it.
- [ADR-0012](0012-split-adapter-rule-boundary-vs-real-seam.md): each interface to an outside system (a port) has 1 production implementation and 1 fake, and it counts as a real point of substitution (a seam) only with 2 production implementations.
- [ADR-0014](0014-a-library-must-remove-more-code-than-it-adds.md): a library must remove more code than it adds, and only the result type is hand-written.

## Related pages

- [Decision log](../decision-log.md): the current decisions and why each was made.
- [Writing style](../writing-style.md): how we write docs and ADRs.
- [Requirements](../system/requirements.md): the entry page of Decide.
