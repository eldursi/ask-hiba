# ADR-0011 - An AWS claim needs live evidence before code relies on it

- **Status:** accepted
- **Date:** 2026-06-22
- **Decision:** Code relies on an AWS claim only after live evidence from the target account or the bill confirms it.
- **Decided by:** owner

## Context

AWS documentation and blog posts describe what a service is meant to do. Our system is built on new Bedrock features, and the facts about them are often wrong in detail. For example, contextual grounding rejected every call that lacked the `query` input, as well as the source and the answer. The call that creates a data source also needed a connector type that the documentation did not show.

Code written on a wrong claim fails at deploy time or at run time, and a wrong price estimate shows up on the bill.

## Decision

We treat documentation and blog posts as a design baseline, not as proof. Before code relies on an AWS claim, we capture live evidence in the target account or on the bill:

1. Availability: the service, model or feature exists in eu-west-1 (or the EU Region the rule allows), and we can create it.
2. Provisioning: CloudFormation or CDK accepts the shape we write, proven by a deploy.
3. Runtime: the API call returns the documented shape, proven by a live call.
4. Pricing: the measured cost matches the estimate, checked against the bill or Cost Explorer.

Until that evidence exists, the claim stays marked `[VERIFY]`, so a reader can see what is unproven.

The rule covers claims that code relies on. A claim that only appears in a document needs no live test, but it carries the `[VERIFY]` mark until we have evidence.

We considered trusting the AWS documentation without a live test. We did not choose it because the documentation is often wrong in detail for the new Bedrock features we use.

## Consequences

- Each AWS claim costs a live test before code uses it, and the test finds errors that the documentation hides.
- A claim without evidence carries the `[VERIFY]` mark.
- We revisit this decision if AWS documentation proves reliable for new features, or if live tests stop finding errors.

## Where it lives

| What | Where |
| --- | --- |
| Evidence rule and the `[VERIFY]` mark | AGENTS.md rule 10 |
| Example: contextual grounding needs the query, the source and the answer | [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| Example: the data source call needs a connector type | `CreateDataSource` |
| Engine | [ADR-0016](0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [AWS services](../system/services.md): the AWS behaviour that the code relies on.
- [Status and risks](../system/status-and-risks.md): which claims are proven live.
