# Production deployment configuration

This page lists every key of `production.json`: what it does, whether it is required, its default and an example. The deploy steps, and where each value comes from, are in the [deployer guide](../DEPLOYER.md). The CI rules are in the GitLab CI pipeline page (`docs/ci-pipeline.md`, on the documentation site).

`production.json` is the checked-in, non-secret configuration for the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. It holds placeholders until we know the destination account and the sources to import. The structure check, `deploy:validate`, accepts those placeholders, but `deploy:review` and `deploy:production` refuse the required placeholders and half-configured sources before they call CDK. A source that is not used keeps its empty list and its placeholder URL while the other source is configured. Never put a credential in this directory: the parser refuses any key whose name contains `secret`, `token`, `password`, `credential` or `private key`.

The parser is `parseDeploymentConfig` (`infra/deployment-config.ts`). It refuses a key that is not on this page, a missing required key, and a value outside its range, with an error that names the key. Each query Lambda setting, with the context key that sets it, is listed in `contracts/query-settings.ts`.

## Top-level keys

All 6 are required, and each has 1 allowed value or form.

| Key | Value |
|---|---|
| `schemaVersion` | `2` |
| `environment` | `"prod"` |
| `expectedAccountId` | The 12-digit id of the destination account, for example `"123456789012"`. The deploy jobs refuse to run in another account. The placeholder `000000000000` fails the review. |
| `region` | `"eu-west-1"` |
| `targetStacks` | `["RagIngestionStack", "RagRetrievalStack"]`, in that order |
| `context` | The object with the keys below |

## Required context keys

Each key must be in the file. A list may be empty where the table says so.

| Key | What it does | Example |
|---|---|---|
| `modelArn` | The answer model: an `eu.` system inference profile, or a tagged application inference profile, in eu-west-1. A placeholder that contains `replace-me` fails the review. | `"arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0"` |
| `embeddingModelArn` | The Knowledge Base embedding model: a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. There is no default in the code. Cannot change in place: a change replaces the Knowledge Base, and every document must be indexed again. | `"arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0"` |
| `dailyCap` | The org-wide number of questions per UTC day. A positive integer. | `125` |
| `allowedOrigins` | Browser origins that may call the API directly. Keep it empty: Backstage calls the API from its backend. | `[]` |
| `gitlabProjects` | Full GitLab project paths to import. Empty when GitLab is not a source. | `["acme/platform/handbook"]` |
| `gitlabBaseUrl` | The root `https` address of the GitLab host, without `/api/v4`. The placeholder `https://gitlab.example.invalid/replace-me` marks GitLab as not a source. | `"https://gitlab.com"` |
| `confluenceSpaces` | Confluence space keys to import. Empty when Confluence is not a source. | `["ENG", "OPS"]` |
| `confluenceBaseUrl` | The Confluence address for the token type: the gateway form for a scoped token, the site form for a classic token. The placeholder `https://example.atlassian.net` marks Confluence as not a source. | `"https://api.atlassian.com/ex/confluence/<cloud id>"` |
| `groundingThreshold` | The grounding score below which an answer is refused. More than 0, at most 1. | `0.6` |
| `numberOfResults` | Passages retrieved per question. A positive integer. | `12` |
| `suppressDeprecated` | `true` leaves documents marked deprecated out of the search. | `true` |
| `opsAlertEmail` | The email address that receives alarms, sync failure emails and thumbs-down reports. A `.invalid` or `replace-me` address fails the review. | `"rag-ops@acme.com"` |

## Optional context keys

A key that we leave unset keeps the stack default.

| Key | Default | What it does |
|---|---|---|
| `apiProtection` | `none` | `none`: no authentication, anyone with the URL can read the corpus. `secret-header`: the query Lambda accepts a request only with the header `x-rag-shared-secret` equal to the `ProxySecret` secret that `RagRetrievalStack` creates; other callers get 403 `request/forbidden` before the cost guard. The owner accepted mode `none` (ADR-0019), and ADR-0020 decides mode `secret-header`. Set the secret value after the deploy, and the same value as `rag.sharedSecret` in Backstage (`frontend/packages/backstage-plugin-rag/README.md`). There is no third mode. |
| `conversationWindowTurns` | 6 | How many of the latest turns a follow-up session keeps and sends to the model, from 1 to 20. Each extra turn adds its question and answer to 2 model calls per follow-up. |
| `monthlyBudgetUsd` | 84 | The tag-scoped monthly budget, a positive integer. It alerts OpsAlerts at 50 % and 80 % actual and 100 % forecast, and sets the Spend stop at 100 % actual. |
| `dailyBudgetUsd` | 20 | The tag-scoped daily budget, a positive integer. Alert only. |
| `refusalAlarmCount` | 3 | The number of refused questions within the window that sends the refusals alarm email. A whole number from 1 to 100. Example: `5`. |
| `refusalAlarmMinutes` | 15 | The length of that window in minutes. A whole number from 1 to 1440. Example: `30`. |
| `organizationManagementAccount` | `false` | `true` only in the AWS Organizations management account: the anomaly monitor then watches the `project` tag. Otherwise it watches AWS services. |
| `anomalyMonitorArn` | unset | The account's existing AWS-services Cost Anomaly monitor (`arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`). An account holds only 1; when an AWS-services monitor already exists and this key is unset, the deploy fails with "Limit exceeded". |
| `syncSchedulesEnabled` | `false` | `true` turns on 1 ImportSource schedule per configured source. Each schedule runs at 03:00 and 12:00 UTC. Leave it off until a manual sync with the real tokens completes. |
| `sourceImport` | unset | Per source (`gitlab`, `confluence`): `requestsPerMinute` (defaults 200 and 300, unmeasured) and `concurrency` (default 1, at most 40). Example: `{"gitlab": {"concurrency": 3}}`. `requestsPerMinute` must be at least 50 x `concurrency` for GitLab (2 requests per file: the file and its commit) and 25 x `concurrency` for Confluence: at the default rates GitLab `concurrency` is at most 4 and Confluence at most 12. Synth refuses a value outside its limits, with an error that names the setting. `concurrency` is the importer's reserved concurrency: the account limit must be at least 20 + both `concurrency` values + 100 (section 2, check 8 of the deployer guide). Each importer call gets `requestsPerMinute / concurrency`, so a higher `concurrency` does not raise the source rate. |
| `nonAnswerCheckModelArn` | `modelArn` | A cheaper model for the yes or no Non-answer check and the follow-up rewrite. The same form as `modelArn`. A different model gets its own tagged copy. |
| `generationTemperature` | 0.2 | The answer model temperature, from 0 to 1. |
| `generationMaxOutput` | 800 | The most output tokens of 1 answer, from 64 to 4096. The deploy passes it as the CDK context `generationMaxTokens`. |
| `indexWarnAfterHours` | 48 | The index age in hours after which an answer reports the index as stale. A positive integer. |
| `rerankerModelArn` | unset | A foundation-model ARN in eu-central-1 (the only EU Region with Rerank). Set, it adds a Rerank step. The production model Region check does not resolve this ARN. |
| `guardrailTier` | `classic` | `standard` puts the input-output guardrail on the Standard tier, through the EU guardrail profile `eu.guardrail.v1:0`. The grounding guardrail is always Standard. |

Both budgets see spend only after the `project` cost-allocation tag is active. The tag key can take up to 24 hours to appear on the Cost allocation tags page; after activation, the cost data shows the change after up to 24 more hours. Budget data then updates up to 3 times a day. So the daily question cap stays the real-time limit.

`modelArn` is the `eu.` system inference profile. `RagRetrievalStack` copies it into an application inference profile with the tag `project=rag-system`, and the query Lambda calls that copy. A `nonAnswerCheckModelArn` that names a different model gets its own copy. A `modelArn` that is already an application inference profile is used as it is.

## CI rules

The commands that check and deploy this file, and the rules that protect the 2 production jobs, are on the GitLab CI pipeline page (`docs/ci-pipeline.md`, on the documentation site).

All pages: the documentation home is `docs/index.md`.
