# Architecture decision records

We record each rule of the system, with the reasoning behind it, as an architecture decision record (ADR), and this page lists them by theme. To write a new ADR, we start from the [template](template.md) and follow the rules in the [writing style](../writing-style.md).

The numbers have gaps because a number is never reused: when we merge or retire an ADR, its number stays unused.

## Cost

- [ADR-0007](0007-3-independent-layers-control-the-cost-of-the-whole-project.md): 3 independent layers, a daily question cap, a Spend stop and budgets, control the cost of the whole project, with no per-team cost logic.

## Answering

- [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md): every answer passes 1 grounding check, the Answer policy, which refuses an answer that the cited sources do not support, and a Refusal is a normal reply.
- [ADR-0027](0027-a-stale-or-unreadable-index-still-answers-and-says-so.md): an index that is stale (older than the warning limit) or unreadable still answers and says so.

## Ingestion

- [ADR-0010](0010-the-corpus-holds-only-content-that-every-employee-can-read.md): the corpus (the pages we import) holds only content that every employee can read, and there is no document-level access control.
- [ADR-0021](0021-both-knowledge-base-data-sources-use-semantic-chunking.md): both data sources of the Knowledge Base (the GitLab one and the Confluence one) use semantic chunking.
- [ADR-0022](0022-each-source-import-ends-with-a-queued-index-request.md): each source import ends with a queued index request, a message that asks a separate workflow to index that source.
- [ADR-0025](0025-ingestion-runs-on-nodejs.md): ingestion runs on Node.js.
- [ADR-0026](0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md): ingestion keeps the state of each project or space in 1 file.

## Infrastructure and access

- [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md): the system is 2 CloudFormation stacks, ingestion and retrieval, around a classic Bedrock Knowledge Base on an S3 vector bucket that we own, declared as native CloudFormation resources.
- [ADR-0020](0020-api-authentication-is-deferred.md): API authentication is deferred.
- [ADR-0024](0024-the-application-keeps-its-data-in-3-dynamodb-tables.md): the application keeps its data in 3 DynamoDB tables.
- [ADR-0028](0028-aws-names-and-endpoint-discovery-use-ask-hiba.md): AWS names and endpoint discovery use ask-hiba.
- [ADR-0029](0029-documentation-is-served-from-s3-through-the-query-api.md): documentation is served from S3 through the query API.

## Code rules

- [ADR-0012](0012-a-port-is-a-real-seam-only-with-2-production-adapters.md): a port has 1 production adapter and 1 test fake, and it is a real seam only with 2 production adapters.
- [ADR-0014](0014-a-library-must-remove-more-code-than-it-adds.md): a library must remove more code than it adds, and only the Result type, which carries either a value or an error, is hand-written.
