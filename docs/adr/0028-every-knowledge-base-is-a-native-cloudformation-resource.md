# ADR-0028 - Every Knowledge Base is a native CloudFormation resource

- **Status:** accepted
- **Date:** 2026-11-18
- **Decision:** Every Bedrock Knowledge Base is declared as a native CloudFormation resource and never as a custom resource.
- **Decided by:** owner

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. CloudFormation can create one in 2 ways: through the native resource type `AWS::Bedrock::KnowledgeBase`, or through a custom resource, which is a Lambda function that CloudFormation calls to create something it cannot declare itself.

A custom resource is code that we write, test and patch, and CloudFormation sees only what the function reports. A native resource needs none of that code, and CloudFormation manages its whole lifecycle: create, update, replace and delete.

## Decision

We declare every Knowledge Base, and every data source of it, as a native CloudFormation resource. The engine we run is a classic Knowledge Base on S3 Vectors. A Managed Knowledge Base, if the owner ever opens that option, uses the same native resource type with the managed type set, and the CDK version we pin has that property in its low-level resource types.

The rule covers the Knowledge Base and its data sources. It does not cover the vector index. 1 custom resource makes the text field of the index full-text searchable, because the CloudFormation update handler for that property fails. It configures the index and not a Knowledge Base, and it moves to the native property when the handler works.

We considered a custom resource for a Knowledge Base. We did not choose it because the native type covers the need, and a custom resource adds a Lambda to maintain.

## Consequences

- No custom resource exists for a Knowledge Base, so CloudFormation manages its whole lifecycle.
- A Knowledge Base setting that the native type lacks cannot be set until CloudFormation adds the property.
- We revisit this decision if the native type cannot express a setting that we need.

## Where it lives

| What | Where |
| --- | --- |
| Native Knowledge Base rule | AGENTS.md rule 12 |
| Native resource for a Managed Knowledge Base | `AWS::Bedrock::KnowledgeBase` with `Type: MANAGED` |
| CDK version with that property | the `aws-cdk-lib` version in `package.json` |
| Native Knowledge Base and data sources | `CfnKnowledgeBase`, `CfnDataSource` in `infra/constructs/s3-vectors-kb-construct.ts` |
| The 1 custom resource next to them | `TextSearchConfig` in `infra/constructs/s3-vectors-kb-construct.ts` |
| The engine | [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
| Why the Managed Knowledge Base is closed | [D-149](../decision-log.md#d-149) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Stage 4: Index](../system/architecture.md#stage-4-index): the Knowledge Base and its vector index.
- [AWS services](../system/services.md): the Bedrock resources of the stacks.
