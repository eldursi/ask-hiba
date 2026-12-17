# Architecture decision records

In order to keep the reasons behind the design findable, we record each rule of the system as an architecture decision record (ADR), together with the reasoning behind it. To write a new ADR, we start from the [template](template.md) and follow the rules in the [writing style](../writing-style.md).

The numbers have gaps because a number is never reused: when we merge or retire an ADR, its number stays unused.

## Cost

- [ADR-0007](0007-3-independent-layers-control-the-cost-of-the-whole-project.md): 3 independent layers, a daily question cap (the number of questions we answer per day), a Spend stop (the setting that refuses every question once the monthly budget is used up) and budgets, control the cost of the whole project, with no per-team cost logic.

## Answering

- [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md): every answer passes 1 grounding check, and a refusal is a normal reply.
- [ADR-0027](0027-a-stale-or-unreadable-index-still-answers-and-says-so.md): a stale or unreadable index still answers and says so.

## Ingestion

- [ADR-0010](0010-the-corpus-holds-only-content-that-every-employee-can-read.md): the corpus holds only content that every employee can read, and there is no document-level access control.
- [ADR-0021](0021-both-knowledge-base-data-sources-use-semantic-chunking.md): both Knowledge Base data sources use semantic chunking.
- [ADR-0022](0022-each-source-import-ends-with-a-queued-index-request.md): each source import ends with a queued index request.
- [ADR-0025](0025-ingestion-runs-on-nodejs.md): ingestion runs on Node.js.
- [ADR-0026](0026-ingestion-keeps-the-state-of-each-project-or-space-in-1-file.md): ingestion keeps the state of each project or space in 1 file.

## Infrastructure and access

- [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md): the system is 2 CloudFormation stacks, one for ingestion and one for answering, around the Bedrock Knowledge Base that builds the vector index, which stores its vectors in our own S3 vector bucket.
- [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md): the API is public unless a shared secret header protects it.
- [ADR-0024](0024-the-application-keeps-its-data-in-3-dynamodb-tables.md): the application keeps its data in 3 DynamoDB tables.
- [ADR-0028](0028-every-knowledge-base-is-a-native-cloudformation-resource.md): every Knowledge Base is a native CloudFormation resource.

## Code rules

- [ADR-0011](0011-an-aws-claim-needs-live-evidence-before-code-relies-on-it.md): an AWS claim needs live evidence before code relies on it.
- [ADR-0012](0012-a-port-is-a-real-seam-only-with-2-production-adapters.md): a code interface to an outside system (a port) has 1 production adapter and 1 test fake, and it is a real place to swap implementations only with 2 production adapters.
- [ADR-0014](0014-a-library-must-remove-more-code-than-it-adds.md): a library must remove more code than it adds, and only the result type is hand-written.
