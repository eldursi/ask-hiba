# ADR-0025 - Ingestion runs on Node.js

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The 6 kinds of ingestion Lambda (7 functions with 2 sources) run on Node.js 24 and are written in TypeScript.
- **Decided by:** owner

## Context

Ingestion is the part of the system that copies GitLab and Confluence pages into the corpus and asks the Knowledge Base to index them. It runs as 6 Lambdas: the GitLab importer, the Confluence importer, the cleanup of removed projects or spaces, the acceptance Lambda, the finalisation Lambda and the index queue consumer. The cleanup Lambda is deployed once per source, so an account with both sources runs 7 functions.

Node.js and TypeScript are Dunelm's main programming language and runtime, and the query Lambda and every other Lambda in the system already use them. Ingestion needs nothing that only another language provides: it calls the GitLab and Confluence REST APIs and a small set of AWS services.

A second language for ingestion would add a second toolchain, a second test runner and a second layering rule. Additionally, the query Lambda and ingestion share contracts, such as the shape of an index request. With 2 languages, each of those contracts exists twice, and 2 test suites must keep the copies in step.

## Decision

We run the 7 ingestion Lambdas on Node.js 24, write them in TypeScript and bundle them like every other Lambda in the system. The reason is consistency with Dunelm's main language and with the rest of the system.

All ingestion code lives in 1 top-level folder with 4 parts:

- The core holds the code with no AWS SDK import: the engine, the metadata files and the source content.
- The sources part holds the GitLab and Confluence REST clients and adapters.
- The AWS part holds the adapters for S3, DynamoDB, Step Functions, Bedrock, CloudWatch and Secrets Manager.
- The handlers part holds 1 entry file per Lambda. These are the only files that read the process environment.

We considered Python. We did not choose it because it is not Dunelm's main language, and it adds a second toolchain and a second copy of every shared contract.

We also considered putting the code in the query Lambda's folder. We did not choose that, because the query Lambda has its own rule for environment variables and 1 wiring file.

## Consequences

Ingestion and the query Lambda share 1 toolchain, with 1 language, 1 test runner and 1 layering rule, and they share contract types directly. No production code is Python, and a test fails on any `.py` file under the ingestion folder. Python stays in the repository for `zensical` (the docs builder) and for the scripts that build the documentation diagrams. The evaluation code also runs on Node.js with the same rule, and a test fails on any `.py` file in its folder.

Ingestion depends on 5 AWS SDK packages that the owner approved, and on the 2 DynamoDB packages that the query Lambda already uses.

The HTTP client for the source APIs refuses redirects. So no access token follows a redirect to another host.

We revisit this decision if Dunelm changes its main language, or if ingestion needs a library that exists only for another language.

## Where it lives

| What | Where |
| --- | --- |
| Ingestion code (top-level folder `ingestion/`) | `ingestion/core/`, `ingestion/sources/`, `ingestion/aws/`, `ingestion/handlers/` |
| Only files that read the environment | `process.env`, in `ingestion/handlers/` |
| Bundling | `NodejsFunction` |
| Query Lambda folder (not used for ingestion) | `src/` |
| Tests that fail on a `.py` file | `tests/no-python-ingestion.test.ts`, `tests/no-python-eval.test.ts` |
| The 5 approved AWS SDK packages | `@aws-sdk/client-s3`, `client-sfn`, `client-bedrock-agent`, `client-cloudwatch`, `client-secrets-manager` |
| The 2 DynamoDB packages | `@aws-sdk/client-dynamodb`, `@aws-sdk/lib-dynamodb` |
| Redirect refusal | `redirect: 'error'` in the HTTP client |
| Evaluation code | `eval/` |
| Python that stays | `zensical` and `docs/assets/diagrams/` |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Stage 1: Ingestion](../system/architecture.md#stage-1-ingestion): the ingestion code.
- [Languages and dependencies](../system/dependencies.md): the languages and packages we use.
