# ADR-0011: An AWS claim needs live evidence before code relies on it

- **Status:** accepted
- **Date:** 2026-06-22
- **Decision:** Code relies on an AWS claim only after live evidence from the target account or the bill confirms it.
- **Decided by:** Hiba Eldursi

## Context

AWS documentation and blog posts describe what a service is meant to do. Our system is built on new features of Amazon Bedrock, the AWS service that provides our Knowledge Base, and the facts about them are often wrong in detail. For example, contextual grounding, the Bedrock check that tests whether an answer is supported by its sources, rejected every call that lacked the `query` input, as well as the source and the answer. The call that creates a data source in the Knowledge Base (the S3 location the Knowledge Base reads documents from to build the index) also needed a connector type, the setting that names what kind of store the data source reads from, and the documentation did not show it. The design of the Knowledge Base is in [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md).

Code written on a wrong claim fails at deploy time or at run time, and a wrong price estimate shows up on the bill.

## Decision

In order to avoid code built on wrong claims, we use documentation and blog posts as the design baseline, and before code relies on an AWS claim we capture live evidence in the target account or on the bill:

1. We check that the service, model or feature exists in eu-west-1, or in another EU Region that our EU-only rule allows, and that we can create it.
2. In order to check that CloudFormation accepts what we write, we deploy the CDK code, which generates the CloudFormation template that creates the AWS resources.
3. We make a live call, to check that the API returns the documented shape.
4. We compare the measured cost with the estimate, in the bill or in Cost Explorer, the AWS cost report.

Until that evidence exists, we list a claim that code relies on in Status and risks, with what would settle it, so a reader can see which claims have no evidence yet. The page that states the claim says only what we know, with words such as "an estimate" or "we have not measured it".

The rule covers claims that code relies on. A claim that only appears in a document needs no live test, but it stays on that list until we have evidence.

We considered trusting the AWS documentation without a live test. We did not choose it because the documentation is often wrong in detail for the new Bedrock features we use.

## Consequences

- Each AWS claim costs a live test before code uses it, and the test finds errors that the documentation does not show.
- We revisit this decision if AWS documentation turns out reliable for new features, or if live tests stop finding errors.

## Where it lives

| What | Where |
| --- | --- |
| Evidence rule | AGENTS.md rule 10 |
| The list of claims without evidence | [Status and risks](../system/status-and-risks.md) |
| The EU-only rule for Regions | AGENTS.md rule 1 |
| Example: contextual grounding needs the query, the source and the answer | [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| Example: creating a data source needs a connector type | `dataSourceConfiguration` of the `CfnDataSource` in `infra/constructs/s3-vectors-kb-construct.ts` |
| The Knowledge Base the claims concern | [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |
