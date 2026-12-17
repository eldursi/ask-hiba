# ADR-0028: Every Knowledge Base is a native CloudFormation resource

- **Status:** accepted
- **Date:** 2026-11-18
- **Decision:** Every Bedrock Knowledge Base is declared as a native CloudFormation resource and never as a custom resource.
- **Decided by:** Hiba Eldursi

## Context

A Bedrock Knowledge Base is the AWS service that chunks documents, embeds them and indexes them for search. CloudFormation can create one in 2 ways: through the native resource type `AWS::Bedrock::KnowledgeBase`, or through a custom resource, which is a Lambda function that CloudFormation calls to create something it cannot declare itself.

In order to avoid code that we write, test and patch, we declare Knowledge Bases as native resources. CloudFormation then manages their whole lifecycle: create, update, replace and delete.

A custom resource is code that we write, test and patch, and CloudFormation sees only what the function reports.

## Decision

We declare every Knowledge Base, and every data source of it, as a native CloudFormation resource.

The engine we run is a Knowledge Base that keeps its vectors in an S3 Vectors bucket. We call it classic to tell it from a Managed Knowledge Base.

A Managed Knowledge Base, if we open that option, uses the same native resource type with its Type property set to MANAGED, which the CDK version we pin supports.

The rule covers the Knowledge Base and its data sources. It does not cover the vector index, which is the S3 Vectors index that holds the embeddings the Knowledge Base searches. One custom resource makes the text field of the vector index full-text searchable, because the CloudFormation update handler for that property fails. It configures the vector index, which is not a Knowledge Base, and we move it to the native property once CloudFormation's update handler for that property succeeds.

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
| The one custom resource next to them | `TextSearchConfig` in `infra/constructs/s3-vectors-kb-construct.ts` |
| The engine | [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
| Why the Managed Knowledge Base is closed | [D-149](../decision-log.md#d-149) |
