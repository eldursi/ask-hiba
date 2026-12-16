# ADR-0018 - Budgets filter on this project's cost-allocation tag, not on the whole account

- **Status:** accepted
- **Date:** 2026-11-18
- **Decision:** Every resource carries the cost-allocation tag `project = rag-system`, and both AWS budgets filter on it.
- **Decided by:** owner

## Context

`rag-system` shares 1 AWS account in eu-west-1 with another project. Every stack name starts with `Rag`. A cost-allocation tag is a label on a resource that lets AWS group spend.

An AWS budget with no filter measures the whole account. In a shared account, the other project's spend can push the monthly budget over its limit and engage the Spend stop, which stops `/query`. This failure has no upper bound and is outside our control.

A filter on the tag removes that coupling, but it adds a prerequisite that fails silently. The Deployer must activate `project` as a cost-allocation tag in the Billing console. Until then, the filter matches no spend, so the budgets never reach 100 % and the monthly budget never sets the Spend stop, with no alarm and no error.

Activation is slow and does not look back:

- A new tag key can take up to 24 hours to appear on the Cost allocation tags page. Activation then takes effect at once, and Cost Explorer shows it after up to 24 more hours.
- A standalone AWS account activates the tag itself. In an AWS Organizations account, only the management account can.
- Activation does not backfill earlier usage.

## Decision

We tag every resource with `project = rag-system` and filter both budgets on that tag. The rule has 4 parts:

1. 1 tag, defined once. The key, the value and the AWS Budgets filter string come from 1 place in the infrastructure code.
2. On every resource. The app adds the tag at the top level, so it reaches every resource in every stack.
3. Both budgets filter on it. The monthly budget (the automatic stop) and the daily budget (alert only) both carry the tag filter. A budget with no filter is not supported.
4. Pinned. An architecture test checks the filter on both budgets.

The anomaly monitor depends on the account type. AWS allows a tag-based anomaly monitor only in the management account. If the deployment sets the organization management account context, the monitor watches `project = rag-system`. Otherwise, which is the default, it watches AWS services across the whole account, so it also sees the other project's spend. In both cases it only alerts and never sets the Spend stop.

The real-time layers, the daily cap and the Spend stop, do not depend on the tag.

The tag does not separate the 2 projects in these areas:

- Bedrock throughput quotas per account and Region.
- Lambda concurrency: `QueryFn` reserves 20 and each importer reserves its configured concurrency; the cleanup, acceptance, finalisation and index consumer Lambdas and the Budget watcher use the unreserved rest.
- General service quotas and the IAM blast radius.

We considered no filter. We did not choose it because the other project's spend then engages the Spend stop. We considered a daily limit large enough for both projects. We did not choose it because the limit then does not protect this project. We considered separate AWS accounts. They are the only complete fix, including for the shared quotas above, but they take several days of work to set up.

## Consequences

Because the budgets see only tagged spend, the other project cannot trip the Spend stop.

A missing tag activation is a silent failure, but Cost Explorer shows it: if `project$rag-system` spend is absent, the tag is not active. In the live dev account the tag is active in the Billing console, and Cost Explorer shows `project$rag-system` spend of 1.17 USD over a 30-day window. Not yet verified: `[VERIFY: split the tagged spend by service to see the Bedrock model profile line]`.

The 2 projects still share quotas, concurrency and IAM. The default anomaly monitor also sees the other project's spend.

We revisit this decision if the 2 projects move to separate AWS accounts.

## Where it lives

| What | Where |
| --- | --- |
| Tag key, value and filter string | `infra/config.ts`: `COST_TAG_KEY = 'project'`, `COST_TAG_VALUE = 'rag-system'`, `COST_TAG_FILTER = 'user:project$rag-system'` (the AWS Budgets filter grammar `user:<key>$<value>`) |
| Tag on every resource | `Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE)` in `buildApp()`, `infra/app.ts` |
| Budget filter | `costFilters: { TagKeyValue: ['user:project$rag-system'] }` on the monthly and the daily budget |
| Test that pins the filter on both budgets | `tests/architecture/cost-controls.architecture.test.ts` |
| Tag activation step | [deployer guide](../deployer-guide.md) section 4, step 10 |
| Anomaly monitor mode | context `organizationManagementAccount=true` |
| Real-time layers | ADR-0007 |
| Shared areas | `docs/system/services.md`, "Cross-project coupling" |
