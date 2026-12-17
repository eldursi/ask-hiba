# Configuration reference

In order to show what each deploy setting does, this reference gives its range and default for every key of `deployment/production.json`, every other CDK context key, the environment variables of each Lambda function and the secrets. To follow the steps, which say which value to use, start at the [deployer guide](../deployer-guide.md).

## The production file

`deployment/production.json` is the checked-in, non-secret configuration for the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. The checked-in file holds placeholders for the destination account and the sources, and the review refuses them. A structure check accepts those placeholders. The review and the deploy refuse the required placeholders and half-configured sources before they call CDK. A source that is not used keeps its empty list and its placeholder URL while the other source is configured.

Never put a credential in the file. The parser refuses any key whose name contains `secret`, `token`, `password`, `credential` or `private key`. It also refuses a key that is not on this page, a missing required key and a value outside its range, with an error that names the key.

A parser checks the file, and the review rules refuse the placeholders. The table gives the exact names.

| What | Name |
|---|---|
| Structure check | `deploy:validate` |
| Review | `deploy:review` |
| Deploy | `deploy:production` |
| Parser | `parseDeploymentConfig` in `infra/deployment-config.ts` |
| Review rules | `assertDeployableProductionConfig` in `infra/deployment-config.ts` |

### Top-level keys

All 6 are required, and each has one allowed value or form.

| Key | Value |
|---|---|
| `schemaVersion` | `2` |
| `environment` | `"prod"` |
| `expectedAccountId` | The 12-digit id of the destination account, for example `"123456789012"`. The deploy jobs refuse to run in another account. The placeholder `000000000000` fails the review. |
| `region` | `"eu-west-1"` |
| `targetStacks` | `["RagIngestionStack", "RagRetrievalStack"]`, in that order |
| `context` | The object with the keys below |

### Required context keys

Each key must be in the file. A list can be empty where the table says so.

| Key | What it does | Example |
|---|---|---|
| `modelArn` | The answer model: an `eu.` system inference profile, or a tagged application inference profile, in eu-west-1. A placeholder that contains `replace-me` fails the review. | `"arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0"` |
| `embeddingModelArn` | The Knowledge Base embedding model: a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. There is no default in the code. It cannot change in place: a change replaces the Knowledge Base, and every document must be indexed again. | `"arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0"` |
| `dailyCap` | The org-wide number of questions per UTC day. Each question that passes the check of the Spend stop, the item in DynamoDB that makes every question refused, counts, also when it ends in a Refusal. A positive integer. | `125` |
| `allowedOrigins` | Browser origins that can call the API directly. Keep it empty: Backstage calls the API from its backend. | `[]` |
| `gitlabProjects` | Full GitLab project paths to import. Empty when GitLab is not a source. | `["acme/platform/handbook"]` |
| `gitlabBaseUrl` | The root `https` address of the GitLab host, without `/api/v4`. The placeholder `https://gitlab.example.invalid/replace-me` marks GitLab as not a source. | `"https://gitlab.com"` |
| `confluenceSpaces` | Confluence space keys to import. Empty when Confluence is not a source. | `["ENG", "OPS"]` |
| `confluenceBaseUrl` | The Confluence address for the token type: the gateway form for a scoped token, the site form for a classic token. The placeholder `https://example.atlassian.net` marks Confluence as not a source. | `"https://api.atlassian.com/ex/confluence/<cloud id>"` |
| `groundingThreshold` | The grounding score below which an answer is refused. More than 0, at most 1. | `0.6` |
| `numberOfResults` | Passages retrieved per question. A positive integer. | `12` |
| `suppressDeprecated` | `true` leaves documents marked deprecated out of the search. | `true` |
| `opsAlertEmail` | The email address of the ops topic, the SNS topic `OpsAlerts` that emails alarms, sync failure emails and thumbs-down reports to it. A `.invalid` or `replace-me` address fails the review. | `"rag-ops@acme.com"` |

A deploy without the production file, such as a dev deploy, can leave out some of these keys, and the code default then applies. The context keys `rerankCandidates` and `passagesToModel` are not in the production file and apply only with a reranker.

| Key | Code default |
|---|---|
| `dailyCap` | 40 |
| `groundingThreshold` | 0.7 |
| `numberOfResults` | 12 |
| `suppressDeprecated` | `true` |
| `rerankCandidates` | 100 |
| `passagesToModel` | 20 |

### Optional context keys

A key that we leave unset keeps the stack default.

| Key | Default | What it does |
|---|---|---|
| `apiProtection` | `none` | Who can call the API. See "API protection" below. |
| `conversationWindowTurns` | 6 | How many of the latest turns a follow-up session keeps and sends to the model, from 1 to 20. Each extra turn adds its question and answer to 2 model calls per follow-up. |
| `monthlyBudgetUsd` | 84 | The tag-scoped monthly budget, a positive integer. It alerts the ops topic at 50 % and 80 % actual and 100 % forecast, and sets the Spend stop at 100 % actual. |
| `dailyBudgetUsd` | 20 | The tag-scoped daily budget, a positive integer. Alert only. |
| `refusalAlarmCount` | 3 | The number of refused questions within the window that sends the refusals alarm email, however many questions were answered. A whole number from 1 to 100. Example: `5`. |
| `refusalAlarmMinutes` | 15 | The length of that window in minutes. A whole number from 1 to 1440. Example: `30`. |
| `organizationManagementAccount` | `false` | `true` only in the AWS Organizations management account: the anomaly monitor then watches the `project` tag. Otherwise it watches AWS services. |
| `anomalyMonitorArn` | unset | The account's existing Cost Anomaly monitor for AWS services (`arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`). An account holds only one. When such a monitor already exists and this key is unset, the deploy fails with "Limit exceeded". |
| `syncSchedulesEnabled` | `false` | `true` turns on a schedule for each configured source, which starts ImportSource, the step function that imports a source. Leave it off until a manual sync with the real tokens completes. |
| `sourceImport` | unset | The import rate and concurrency per source. See "Import rate and concurrency" below. Example: `{"gitlab": {"concurrency": 3}}`. |
| `nonAnswerCheckModelArn` | `modelArn` | A cheaper model for the yes or no Non-answer check and the follow-up rewrite, in the same form as `modelArn`. A different model gets its own tagged copy. |
| `generationTemperature` | 0.2 | The answer model temperature, from 0 to 1. |
| `generationMaxOutput` | 800 | The most output tokens of a single answer, from 64 to 4096. The deploy passes it as the CDK context `generationMaxTokens`. |
| `indexWarnAfterHours` | 48 | The index age in hours after which an answer reports the index as stale. A positive integer. |
| `rerankerModelArn` | unset | A foundation-model ARN in eu-central-1, the only EU Region with Rerank. When set, it adds a Rerank step, which sends the question and the retrieved passages to eu-central-1. A production configuration refuses any other Region. The production model Region check does not resolve this ARN. The step needs no credential, because it runs under the query role's IAM grant. |
| `guardrailTier` | `classic` | `standard` puts the input-output guardrail on the Standard tier, through the EU guardrail profile `eu.guardrail.v1:0`, so its check can run in another EU Region. The grounding guardrail is always Standard. |

### API protection

The key `apiProtection` decides who can call the API, and there is no third mode.

- In mode `none`, the API has no authentication, and anyone with the URL can read the corpus. This is an accepted risk because the corpus holds only content every employee can read.
- When the API requires a shared secret, the query function refuses every request that lacks it, with HTTP 403 `request/forbidden` before the cost guard. You set the secret value after the deploy, and the same value in Backstage, as the plugin README describes.
  - The mode is `secret-header`, and the header is `x-rag-shared-secret`.
  - The secret is `ProxySecret` in `RagRetrievalStack`.
  - The Backstage setting is `rag.sharedSecret`, and the README is `frontend/packages/backstage-plugin-rag/README.md`.

The reasoning behind the 2 modes and the risk of mode `none` are in the [decision record on API protection](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md).

### Backstage settings

The Backstage plugins read the API address and, in mode `secret-header`, the shared secret from the Backstage configuration. The backend plugin checks the Backstage sign-in and forwards `/query` and `/feedback` to the API. The plugin README is the install guide.

| Setting or name | What it is |
|---|---|
| `app-config.yaml` | The Backstage configuration file |
| `rag.apiBaseUrl` | Required. The `QueryApiEndpoint` output |
| `rag.sharedSecret` | A Backstage secret, sent as `x-rag-shared-secret` in mode `secret-header` |
| `@internal/plugin-rag-backend` | The backend plugin |
| `frontend/packages/backstage-plugin-rag/README.md` | The install guide |

### Import rate and concurrency

The key `sourceImport` sets, per source (`gitlab`, `confluence`), how fast the importer calls the source and how many importer calls run at once. Each importer call gets `requestsPerMinute / concurrency`, so a higher concurrency does not raise the rate of the source. The default rates are settings, not measured numbers.

CDK synth, the CDK step that builds the CloudFormation templates before a deploy, refuses a concurrency at which a step of 25 documents would take longer than the 60 s between the importer's stop point and its duration alarm. Therefore `requestsPerMinute` must be at least 50 x `concurrency` for GitLab, which reads 2 requests per file (the file and its commit), and 25 x `concurrency` for Confluence. Synth also refuses a concurrency above 40, the application cap. Each refusal names the setting.

| Source | Default `requestsPerMinute` | Default `concurrency` | Rate needed per unit of concurrency | Highest `concurrency` at the default rate |
|---|---|---|---|---|
| GitLab | 200 | 1 | 50 | 4 |
| Confluence | 300 | 1 | 25 | 12 |

The concurrency is also the importer's reserved Lambda concurrency. Therefore the account limit must be at least 20 + both `concurrency` values + 100, as the Lambda concurrency check in [1. Prepare](prepare.md#check-the-aws-account) shows.

The rules and their constants are in one file, which the table names.

| Item | Name |
|---|---|
| Rules file | `infra/constructs/sync-timing.ts` |
| Default rates and concurrency | `SOURCE_IMPORT_DEFAULTS` |
| Requests per document | `IMPORT_REQUESTS_PER_DOCUMENT` |
| Step headroom | `IMPORT_STEP_HEADROOM_SECONDS` |
| Concurrency cap | `MAX_IMPORT_CONCURRENCY` |

### Budgets and the cost tag

Both budgets see spend only after the `project` cost-allocation tag is active. The tag key can take up to 24 hours to appear on the Cost allocation tags page, and after activation the cost data shows the change after up to 24 more hours. Budget data then updates up to 3 times a day. As a result, the Daily question cap stays the real-time limit.

The answer model is an EU system inference profile. The retrieval stack copies it into an application inference profile that carries the cost tag `project=rag-system`, and the query function calls that copy. The setting is `modelArn`. Do not create that copy by hand. A `nonAnswerCheckModelArn` that names a different model gets its own copy. A `modelArn` that is already an application inference profile is used as it is.

## Sizing and long lists

A sync run and the project and space lists have size limits, but a deployer needs only one rule from them: if synth refuses a list, stop and report.

### What one run covers

ImportSource, the step function that imports a source, starts a separate run for each project or space, and Step Functions starts the next run when one ends. The concurrency setting decides how many run at once. Each of these runs loops an importer call of up to 15 minutes, which is the Lambda maximum, and the importer returns `more`, `retry`, `complete` or `failed`.

There is no limit on the number of importer calls in a run. The timeout of ImportSource bounds a run, and the AWS limit of 25,000 events per execution history is a second limit. The list size does not bound the run, because each of these runs has its own execution history. Only changed documents are read, so after the first sync an unchanged project or space costs few calls. The `RAG_INGEST_SCOPE_DONE` log lines give the real request numbers per project or space after the first run [VERIFY: needs a real GitLab or Confluence sync].

When a run takes too long, the saved progress survives, but another sync of that source cannot start until the lock on the source runs out, so only one sync of a source runs at a time. The lock runs out at its expiry, plus the drain time when marking the source as draining fails. When ImportSource times out, a first import loses about 1 day per timeout. [When the next import can run](../system/failure-modes-document-path.md#when-the-next-import-can-run) gives the lock timings. To resume sooner than the next scheduled run, start ImportSource by hand once per source, as the first sync in [3. Hand over](hand-over.md#run-the-first-sync) does. A sync that finds the source locked by another run is skipped.

When an importer call times out, the run for that project or space returns that it has unsafe writes, so the cleanup Lambda, which removes the documents of projects and spaces that left the allowlist, does not run. ImportSource then marks the source as draining, waits the drain time, releases the lock and sends one ImportFailed email, with no index request. The next run goes on from the state files. If marking the source as draining fails, ImportSource sends one email and keeps the lock, so the source stays locked until the expiry plus the drain time. The importer saves a state file after every batch, and the importer duration alarm warns shortly before the importer timeout. To see these steps, open the diagram below.

??? example "What happens when an importer call times out"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
    flowchart TD
      T1["An importer call times out"] --> T2["The run for the project or space<br/>returns unsafe writes (ReturnUnsafeWrites)"]
      T2 --> CL["ImportSafe? sees unsafe,<br/>cleanup does not run"]
      CL --> T3["ImportSource marks draining,<br/>waits the drain time and releases"]
      T3 --> T4["One email, ImportFailed,<br/>no index request"]
      T4 --> T5["The next run goes on<br/>from the state files"]
      CL -.-> M["MarkDraining fails: one email, no release,<br/>the source stays locked until expiry plus the drain time"]

      classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
      class T2 warn
    ```

| Item | Name |
|---|---|
| State file | `ingestion-state/<source>/<URL-encoded project or space>.json` |
| Duration alarms | `GitLabImportDurationAlarm`, `ConfluenceImportDurationAlarm` |
| Sync switch | `syncSchedulesEnabled` |

To see the schedule, each timeout, the batch size and the drain time, read the [sync design](../system/sync-design.md#the-ingestion-path-end-to-end).

### Long project and space lists

The lists live only in the production deploy file. The checked-in file keeps placeholder lists, and the real lists stay in the copy that the company pipeline deploys.

A Lambda function allows 4 KB of environment variables in total, and a long list is far larger. Therefore the production deploy passes each list as a single `--context` value, with no shell. CDK writes it into the importer package as a file, and the importer reads the file when it starts.

A change needs a redeploy, because the list is part of the deployed code. The next sync then uses the new list and deletes the documents of a removed project or space from S3.

A missing, empty or malformed list file makes the importer fail when it starts, and an importer errors alarm fires. The importer never falls back to "index everything", so a bad list stops the sync, not the index.

| Item | Name |
|---|---|
| The lists | `gitlabProjects`, `confluenceSpaces` in `deployment/production.json` |
| How the deploy passes them | `contextArguments` in `infra/deployment-config.ts`, used by `deploy:production` |
| The importer files | `allowed-projects.json`, `allowed-spaces.json` |
| The alarms | `GitLabImportErrorsAlarm`, `ConfluenceImportErrorsAlarm` |

Synth refuses a list when the data that the import run carries between its steps, the state data, passes 200,000 bytes. The import run carries the list once: before the Map state, which starts a run for each entry, the state data holds the list, and after it, the state data holds one result for each entry, which names the entry. The estimate is `4096 + (list bytes) + 120 x (entries)`, and the table shows which list sizes fit.

| List size | Fits? | Source |
|---|---|---|
| 960 GitLab paths of 48 characters | Yes. State data is 4,096 + 48,961 + 120 x 960 = 168,257 bytes, under 200,000. | `checkImportPayload` (`infra/constructs/sync-timing.ts`) and its test |
| 1,145 GitLab paths of 48 characters | Yes, at the limit. State data is 199,892 bytes. 1,146 paths of that length pass 200,000 and synth refuses them. | `checkImportPayload` |
| About 2,500 project paths | No. The state data limit applies first. The limit of a single command-line argument, about 128 KB on Linux, applies later: Linux limits a single argument to 32 pages (`MAX_ARG_STRLEN`), 128 KiB with 4 KiB pages. | [execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html) |

To count and size a list before a deploy, with no AWS call:

```bash
jq '.context.gitlabProjects | length' deployment/production.json
jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
jq '.context.gitlabProjects | 4096 + (tojson | utf8bytelength) + 120 * length' deployment/production.json
```

The third command prints the estimate, which must be 200,000 or less. Use `.context.confluenceSpaces` for Confluence.

## Secrets

We keep every token in Secrets Manager and none in the configuration. No value, token, ARN or account id belongs in this repository, so the table lists names only.

| Logical id | Stack | Holds |
|---|---|---|
| `GitlabToken` | `RagIngestionStack` | The GitLab token, filled after the deploy. A dev deploy with the source mock has no token secrets. |
| `ConfluenceToken` | `RagIngestionStack` | The Confluence service account email and token, filled after the deploy |
| `ProxySecret` | `RagRetrievalStack` | The shared secret of mode `secret-header`, generated by CDK and not empty. Only in that mode. |

The application does not use SSM Parameter Store. The Spend stop item lives in DynamoDB, not in SSM. CDK bootstrap creates its own version parameter, which is infrastructure, not application configuration.

## Context keys outside the production file

A deploy re-supplies each context key with `--context key=value`, because CDK does not remember them. The production deploy builds them from `deployment/production.json`, and a dev deploy passes them by hand. The tables above list the keys of the production file. The keys below are not in that file: the production deploy job sets `env` itself, and the others apply to code defaults, dev deploys or optional stacks.

| Key | What it does |
|---|---|
| `env` | `prod` turns on `RETAIN` and termination protection. The production deploy job sets it. |
| `generationMaxTokens` | The CDK name of `generationMaxOutput`. |
| `nonAnswerCheck` | `on` or `off`: whether the Non-answer check runs. |
| `rerankCandidates`, `passagesToModel` | The Rerank sizes, which apply only with a reranker (see the code defaults above). |
| `evalSchedule` | An EventBridge schedule expression, for example `rate(1 day)`, for a scheduled Evaluation run through `/query`. Each run asks every evaluation case, so it can spend the whole Daily question cap. Unset means no schedule. In mode `secret-header` its requests get 403. |
| `invocationLogging` | `on` or `off`: Bedrock model invocation logging. Only a dev deploy sets it. |
| `docsStack` | `true` adds the optional docs site stack, `RagDocsStack`. |
| `sourceMock`, `sourceMockLatencyMs`, `sourceMockRetryAfterSeconds`, `sourceMockSlowGitlab` | The dev source mock. |

The query keys are the `context` fields in `contracts/query-settings.ts`. The others are read with `tryGetContext` in `infra/`.

## Environment variables

Each Lambda function reads its settings from environment variables that the stacks write.

### The query function

In order to keep the query function's settings in one place, we list all 28 variables, with defaults, readers and context keys, in one contract file. The retrieval stack file parses the context with it, the query API construct writes the variables with it, and the wiring file, which connects the code to its implementations, reads them with it. To see how each variable is set, and which ones the function needs when it starts from a new instance (a cold start), read the [architecture reference](../system/architecture.md#query-lambda-settings).

| Role | File |
|---|---|
| Contract | `contracts/query-settings.ts` |
| Parses the context | `infra/retrieval-stack.ts` |
| Writes the variables | `infra/constructs/query-api-construct.ts` |
| Reads the variables | `src/compose.ts` |

### The other functions and scripts

| Reader | Variables |
|---|---|
| Budget watcher | `SYSTEM_STATE_TABLE_NAME`, `BUDGET_TOPIC_ARN`, `EXPECTED_ACCOUNT_ID` |
| GitLab importer | `S3_BUCKET`, `GITLAB_BASE_URL`, `GITLAB_TOKEN_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION` |
| Confluence importer | `S3_BUCKET`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION` |
| Cleanup function | `SOURCE_NAME`, `S3_BUCKET`, `SYSTEM_STATE_TABLE_NAME` |
| Index acceptance and finalisation functions | `DATA_SOURCES`, `SYSTEM_STATE_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `IMPORT_OWNERSHIP_SECONDS`, `INDEX_OWNERSHIP_SECONDS`, `DRAIN_SECONDS`, `METRIC_NAMESPACE`, `METRIC_NAME` |
| Queue consumer | `STATE_MACHINE_ARN` |
| Scheduled evaluation runner | `RAG_BASE_URL`, `AUDIT_LOG_GROUP` |
| `scripts/deploy-dev.sh` | `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`, `MODEL_ARN`, `MODEL_PROFILE_ID`, `EMBEDDING_MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL`, `ANOMALY_MONITOR_ARN`, `ORGANIZATION_MANAGEMENT_ACCOUNT`, `CHECKS_SKIP_MODEL_PROBE`, `DEPLOY_STACKS` |
| `scripts/quick-check.mjs` | `RAG_BASE_URL`, `RAG_QUICK_CHECK_GROUNDED_Q`, `RAG_QUICK_CHECK_OUT_OF_CORPUS_Q` |
| `pnpm run eval:draft` | `DRAFT_MODEL_ARN` |
| `pnpm run eval:live` | `RAG_BASE_URL`, `RAG_AUDIT_LOG_GROUP`, `EVAL_OBSERVATIONS_OUT` |

The ingestion functions share one list of variable names. Each importer reads its source settings from the environment, and the 2 rate settings come from the `sourceImport.<source>` setting, which has only these 2 keys. The importer has no path-prefix setting: it imports every `.md` path in a configured project. Lambda environment variables hold 4 KB in total, so the project and space allowlists are bundled files.

| Item | Name |
|---|---|
| Shared list of variable names | `contracts/ingestion-env.ts` |
| Source settings readers | `gitlabConfig`, `confluenceConfig` in `ingestion/handlers/importer-config.ts` |
| Reader of `REQUESTS_PER_MINUTE` and `CONCURRENCY` | `ingestion/handlers/run-import.ts` |
| Allowlist files | `allowed-projects.json`, `allowed-spaces.json` |

## Account settings that no stack creates

A person sets 3 account-level settings by hand, because no stack can create them. [1. Prepare](prepare.md) and [3. Hand over](hand-over.md) give the steps for production.

1. Bedrock model access in eu-west-1, for the embedding model that `embeddingModelArn` names and for the Claude model behind the `eu.` inference profile.
2. `cdk bootstrap` for the account and Region.
3. The activation of the `project` cost-allocation tag in the Billing console. Without it, the tag-scoped budgets match no spend and never fire.
