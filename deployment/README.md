# Production deployment configuration

This page holds the optional keys of `production.json`, with their defaults and effects. The deploy steps and the values to use are in the [deployer guide](../DEPLOYER.md), and the CI rules are in the GitLab CI pipeline page (`docs/ci-pipeline.md`, on the documentation site).

`production.json` is the checked-in, non-secret configuration for the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. It holds placeholders until we know the destination account and the sources to import. The structure check, `deploy:validate`, accepts those placeholders, but `deploy:review` and `deploy:production` refuse the required placeholders and half-configured sources before they call CDK. A source that is not used may keep its empty list and its placeholder URL while the other source is configured. Never put a credential in this directory.

The parser and the full key list live in `parseDeploymentConfig` (`infra/deployment-config.ts`). Each query Lambda setting, with the context key that sets it, is listed in `contracts/query-settings.ts`.

## Optional keys

A key that we leave unset keeps the stack default. Validation refuses an unknown value.

| Key | Default | What it does |
|---|---|---|
| `apiProtection` | `none` | `none`: no authentication, anyone with the URL can read the corpus. `secret-header`: the query Lambda accepts a request only with the header `x-rag-shared-secret` equal to the `ProxySecret` secret that `RagRetrievalStack` creates; other callers get 403 `request/forbidden` before the cost guard. The owner accepted mode `none` (ADR-0019), and ADR-0020 decides mode `secret-header`. Set the secret value after the deploy, and the same value as `rag.sharedSecret` in Backstage (`frontend/packages/backstage-plugin-rag/README.md`). There is no third mode. |
| `conversationWindowTurns` | 6 | How many of the latest turns a follow-up session keeps and sends to the model, from 1 to 20. Each extra turn adds its question and answer to 2 model calls per follow-up (D-273). |
| `monthlyBudgetUsd` | 84 | The tag-scoped monthly budget. It alerts OpsAlerts at 50 % and 80 % actual and 100 % forecast, and sets the Spend stop at 100 % actual. |
| `dailyBudgetUsd` | 20 | The tag-scoped daily budget. Alert only. |
| `organizationManagementAccount` | `false` | `true` only in the AWS Organizations management account: the anomaly monitor then watches the `project` tag. Otherwise it watches AWS services. |
| `syncSchedulesEnabled` | `false` | `true` turns on 1 ImportSource schedule per source. Each schedule runs at 03:00 and 12:00 UTC. Leave it off until a manual sync with the real tokens completes. |
| `sourceImport` | unset | Per source (`gitlab`, `confluence`): `requestsPerMinute` (defaults 200 and 300, unmeasured) and `concurrency` (1, at most 40). Example: `{"gitlab": {"concurrency": 3}}`. `requestsPerMinute` must be at least 50 x `concurrency` for GitLab (2 requests per file: the file and its commit) and 25 x `concurrency` for Confluence (D-267): at the default rates GitLab `concurrency` is at most 4 (200 a minute) and Confluence at most 12 (300 a minute). Synth refuses a value outside its limits, with an error that names the setting. `concurrency` is the importer's reserved concurrency: the account limit must be at least 20 + both `concurrency` values + 100 (section 2, check 8 of the deployer guide). Each importer call gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate. |
| `anomalyMonitorArn` | unset | The account's existing AWS-services Cost Anomaly monitor (`arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`). An account holds only 1; when an AWS-services monitor already exists and this key is unset, the deploy fails with "Limit exceeded". |
| `rerankerModelArn` | unset | A foundation-model ARN in eu-central-1 (the only EU Region with Rerank). Set, it adds a Rerank step. The production model Region check does not resolve this ARN. |
| `guardrailTier` | `classic` | `standard` puts the input-output guardrail on the Standard tier, through the EU guardrail profile `eu.guardrail.v1:0`. The grounding guardrail is always Standard (D-291). |
| `embeddingModelArn` | none: required in production | A foundation-model ARN in eu-west-1 with 1024 dimensions. The repository file sets Titan Text Embeddings V2. Cannot change in place: a change replaces the Knowledge Base, and every document must be ingested again. |

Both budgets see spend only after the `project` cost-allocation tag is active. The tag key can take up to 24 hours to appear on the Cost allocation tags page; after activation, the cost data shows the change after up to 24 more hours. Budget data then updates up to 3 times a day. So the daily question cap stays the real-time limit.

`modelArn` is the `eu.` system inference profile. `RagRetrievalStack` copies it into an application inference profile with the tag `project=rag-system`, and the query Lambda calls that copy. A `nonAnswerCheckModelArn` that names a different model gets its own copy. A `modelArn` that is already an application inference profile is used as it is.

## CI rules

The commands that check and deploy this file, and the rules that protect the 2 production jobs, are on the GitLab CI pipeline page (`docs/ci-pipeline.md`, on the documentation site).

All pages: the documentation home is `docs/index.md`.
