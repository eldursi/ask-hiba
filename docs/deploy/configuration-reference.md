# Configuration reference

This page lists every setting a deploy reads: the keys of `deployment/production.json`, the other CDK context keys, the environment variables of each Lambda function and the secrets. The deployer pages say which value to use; this page says what each key does, its range and its default. For the steps, start at the [deployer guide](../deployer-guide.md).

## The production file

`deployment/production.json` is the checked-in, non-secret configuration for the 2 stacks, `RagIngestionStack` and `RagRetrievalStack`. It holds placeholders until we know the destination account and the sources to import. The structure check, `deploy:validate`, accepts those placeholders. The review and the deploy, `deploy:review` and `deploy:production`, refuse the required placeholders and half-configured sources before they call CDK. A source that is not used keeps its empty list and its placeholder URL while the other source is configured.

Never put a credential in the file. The parser refuses any key whose name contains `secret`, `token`, `password`, `credential` or `private key`. It also refuses a key that is not on this page, a missing required key and a value outside its range, with an error that names the key.

The parser is `parseDeploymentConfig` in `infra/deployment-config.ts`, and the review rules are `assertDeployableProductionConfig` in the same file.

### Top-level keys

All 6 are required, and each has 1 allowed value or form.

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
| `dailyCap` | The org-wide number of questions per UTC day. Each question that passes the Spend stop check counts, also when it ends in a Refusal. A positive integer. | `125` |
| `allowedOrigins` | Browser origins that can call the API directly. Keep it empty: Backstage calls the API from its backend. | `[]` |
| `gitlabProjects` | Full GitLab project paths to import. Empty when GitLab is not a source. | `["acme/platform/handbook"]` |
| `gitlabBaseUrl` | The root `https` address of the GitLab host, without `/api/v4`. The placeholder `https://gitlab.example.invalid/replace-me` marks GitLab as not a source. | `"https://gitlab.com"` |
| `confluenceSpaces` | Confluence space keys to import. Empty when Confluence is not a source. | `["ENG", "OPS"]` |
| `confluenceBaseUrl` | The Confluence address for the token type: the gateway form for a scoped token, the site form for a classic token. The placeholder `https://example.atlassian.net` marks Confluence as not a source. | `"https://api.atlassian.com/ex/confluence/<cloud id>"` |
| `groundingThreshold` | The grounding score below which an answer is refused. More than 0, at most 1. | `0.6` |
| `numberOfResults` | Passages retrieved per question. A positive integer. | `12` |
| `suppressDeprecated` | `true` leaves documents marked deprecated out of the search. | `true` |
| `opsAlertEmail` | The email address that receives alarms, sync failure emails and thumbs-down reports. A `.invalid` or `replace-me` address fails the review. | `"rag-ops@acme.com"` |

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
| `monthlyBudgetUsd` | 84 | The tag-scoped monthly budget, a positive integer. It alerts `OpsAlerts` at 50 % and 80 % actual and 100 % forecast, and sets the Spend stop at 100 % actual. |
| `dailyBudgetUsd` | 20 | The tag-scoped daily budget, a positive integer. Alert only. |
| `refusalAlarmCount` | 3 | The number of refused questions within the window that sends the refusals alarm email, however many questions were answered. A whole number from 1 to 100. Example: `5`. |
| `refusalAlarmMinutes` | 15 | The length of that window in minutes. A whole number from 1 to 1440. Example: `30`. |
| `organizationManagementAccount` | `false` | `true` only in the AWS Organizations management account: the anomaly monitor then watches the `project` tag. Otherwise it watches AWS services. |
| `anomalyMonitorArn` | unset | The account's existing Cost Anomaly monitor for AWS services (`arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`). An account holds only 1. When such a monitor already exists and this key is unset, the deploy fails with "Limit exceeded". |
| `syncSchedulesEnabled` | `false` | `true` turns on 1 ImportSource schedule per configured source. Leave it off until a manual sync with the real tokens completes. |
| `sourceImport` | unset | The import rate and concurrency per source. See "Import rate and concurrency" below. Example: `{"gitlab": {"concurrency": 3}}`. |
| `nonAnswerCheckModelArn` | `modelArn` | A cheaper model for the yes or no Non-answer check and the follow-up rewrite, in the same form as `modelArn`. A different model gets its own tagged copy. |
| `generationTemperature` | 0.2 | The answer model temperature, from 0 to 1. |
| `generationMaxOutput` | 800 | The most output tokens of 1 answer, from 64 to 4096. The deploy passes it as the CDK context `generationMaxTokens`. |
| `indexWarnAfterHours` | 48 | The index age in hours after which an answer reports the index as stale. A positive integer. |
| `rerankerModelArn` | unset | A foundation-model ARN in eu-central-1, the only EU Region with Rerank. When set, it adds a Rerank step, which sends the question and the retrieved passages to eu-central-1. A production configuration refuses any other Region. The production model Region check does not resolve this ARN. The step needs no credential, because it runs under the query role's IAM grant. |
| `guardrailTier` | `classic` | `standard` puts the input-output guardrail on the Standard tier, through the EU guardrail profile `eu.guardrail.v1:0`, so its check can run in another EU Region. The grounding guardrail is always Standard. |

### API protection

The key `apiProtection` decides who can call the API, and there is no third mode.

- In mode `none`, the API has no authentication, and anyone with the URL can read the corpus. The Owner accepts this mode in writing.
- When the API requires a shared secret, the query function refuses every request that lacks it, with HTTP 403 `request/forbidden` before the cost guard. You set the secret value after the deploy, and the same value in Backstage, as the plugin README describes.
  - The mode is `secret-header`, and the header is `x-rag-shared-secret`.
  - The secret is `ProxySecret` in `RagRetrievalStack`.
  - The Backstage setting is `rag.sharedSecret`, and the README is `frontend/packages/backstage-plugin-rag/README.md`.

The decision behind the 2 modes, with the risk of mode `none`, is [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md).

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

Synth refuses a concurrency at which 1 step of 25 documents would take longer than the 60 s between the importer's stop point and its duration alarm. Therefore `requestsPerMinute` must be at least 50 x `concurrency` for GitLab, which reads 2 requests per file (the file and its commit), and 25 x `concurrency` for Confluence. Synth also refuses a concurrency above 40, the application cap. Each refusal names the setting.

| Source | Default `requestsPerMinute` | Default `concurrency` | Rate needed per unit of concurrency | Highest `concurrency` at the default rate |
|---|---|---|---|---|
| GitLab | 200 | 1 | 50 | 4 |
| Confluence | 300 | 1 | 25 | 12 |

The concurrency is also the importer's reserved Lambda concurrency. Therefore the account limit must be at least 20 + both `concurrency` values + 100, as the Lambda concurrency check in [1. Prepare](prepare.md#check-the-aws-account) shows.

The rules are in `infra/constructs/sync-timing.ts`: `SOURCE_IMPORT_DEFAULTS`, `IMPORT_REQUESTS_PER_DOCUMENT`, `IMPORT_STEP_HEADROOM_SECONDS` and `MAX_IMPORT_CONCURRENCY`.

### Budgets and the cost tag

Both budgets see spend only after the `project` cost-allocation tag is active. The tag key can take up to 24 hours to appear on the Cost allocation tags page, and after activation the cost data shows the change after up to 24 more hours. Budget data then updates up to 3 times a day. As a result, the Daily question cap stays the real-time limit.

The answer model is an EU system inference profile. The retrieval stack copies it into an application inference profile that carries the cost tag `project=rag-system`, and the query function calls that copy. The setting is `modelArn`. Do not create that copy by hand. A `nonAnswerCheckModelArn` that names a different model gets its own copy. A `modelArn` that is already an application inference profile is used as it is.

## Sizing and long lists

This section gives the size limits of 1 sync run and of the project and space lists. A deployer needs only 1 rule from it: if synth refuses a list, stop and report.

### What 1 run covers

ImportSource starts 1 child execution per project or space, and Step Functions starts the next one when a child ends. The concurrency setting decides how many run at once. Each child loops an importer call of up to 15 minutes, which is the Lambda maximum, and the importer returns `more`, `retry`, `complete` or `failed`.

There is no round cap. The timeout of ImportSource bounds a run, and the AWS limit of 25,000 events per execution history is a second limit. The list size does not bound the run, because each child execution has its own history. Only changed documents are read, so after the first sync an unchanged project or space costs few calls. The `RAG_INGEST_SCOPE_DONE` log lines give the real request numbers per project or space after the first run [VERIFY: needs a real GitLab or Confluence sync].

When a run takes too long, the saved progress survives, but the source stays busy for a while. When ImportSource times out, a first import loses about 1 day per timeout. [When the next import can run](../system/failure-modes-document-path.md#when-the-next-import-can-run) gives the lock timings. To resume sooner than the next scheduled run, start ImportSource by hand once per source, as the first sync in [3. Hand over](hand-over.md#run-the-first-sync) does. A source that another run owns is skipped.

When an importer call times out, the run behaves as the diagram shows. The importer saves a state file after every batch, and the importer duration alarm warns shortly before the importer timeout.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  T1["1 importer call times out"] --> T2["The child returns unsafe writes<br/>(ReturnUnsafeWrites)"]
  T2 --> CL["ImportSafe? sees unsafe,<br/>cleanup does not run"]
  CL --> T3["The parent marks draining,<br/>waits the drain time and releases"]
  T3 --> T4["1 email, ImportFailed,<br/>no index request"]
  T4 --> T5["The next run goes on<br/>from the state files"]
  CL -.-> M["MarkDraining fails: 1 email, no release,<br/>the source stays owned until expiry plus the drain time"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class T2 warn
```

| Item | Name |
|---|---|
| State file | `ingestion-state/<source>/<URL-encoded project or space>.json` |
| Duration alarms | `GitLabImportDurationAlarm`, `ConfluenceImportDurationAlarm` |
| Sync switch | `syncSchedulesEnabled` |

The [architecture reference](../system/sync-design.md#the-ingestion-path-end-to-end) gives the schedule, each timeout, the batch size and the drain time.

### Long project and space lists

The lists live only in the production deploy file. The checked-in file keeps placeholder lists, and the real lists stay in the copy that the company pipeline deploys.

A Lambda function allows 4 KB of environment variables in total, and a long list is far larger. Therefore the production deploy passes each list as 1 `--context` value, with no shell. CDK writes it into the importer package as a file, and the importer reads the file when it starts.

A change needs a redeploy, because the list is part of the deployed code. The next sync then uses the new list and deletes the documents of a removed project or space from S3.

A missing, empty or malformed list file makes the importer fail when it starts, and an importer errors alarm fires. The importer never falls back to "index everything", so a bad list stops the sync, not the index.

| Item | Name |
|---|---|
| The lists | `gitlabProjects`, `confluenceSpaces` in `deployment/production.json` |
| How the deploy passes them | `contextArguments` in `infra/deployment-config.ts`, used by `deploy:production` |
| The importer files | `allowed-projects.json`, `allowed-spaces.json` |
| The alarms | `GitLabImportErrorsAlarm`, `ConfluenceImportErrorsAlarm` |

Synth refuses a list whose state data passes 200,000 bytes. The import run carries the list once: before the Map, the state holds the list, and after it, the state holds 1 result per entry, which names the entry. The estimate is `4096 + (list bytes) + 120 x (entries)`, and the table shows which list sizes fit.

| List size | Fits? | Source |
|---|---|---|
| 960 GitLab paths of 48 characters | Yes. State data is 4,096 + 48,961 + 120 x 960 = 168,257 bytes, under 200,000. | `checkImportPayload` (`infra/constructs/sync-timing.ts`) and its test |
| 1,145 GitLab paths of 48 characters | Yes, just. State data is 199,892 bytes. 1,146 paths of that length pass 200,000 and synth refuses them. | `checkImportPayload` |
| About 2,500 project paths | No. The state data limit applies first. The limit of 1 command-line argument, about 128 KB on Linux, applies later: Linux limits 1 argument to 32 pages (`MAX_ARG_STRLEN`), 128 KiB with 4 KiB pages. | [execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html) |

To count and size a list before a deploy, with no AWS call:

```bash
jq '.context.gitlabProjects | length' deployment/production.json
jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
jq '.context.gitlabProjects | 4096 + 2 * (tojson | utf8bytelength) + 120 * length' deployment/production.json
```

The third command prints the estimate, which must be 200,000 or less. Use `.context.confluenceSpaces` for Confluence.

## Secrets

We keep every token in Secrets Manager and none in the configuration. This section lists names only: no value, token, ARN or account id belongs in this repository.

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
| `docsStack` | `true` adds the optional docs site stack, in dev only. |
| `sourceMock`, `sourceMockLatencyMs`, `sourceMockRetryAfterSeconds`, `sourceMockSlowGitlab` | The dev source mock. |

The query keys are the `context` fields in `contracts/query-settings.ts`. The others are read with `tryGetContext` in `infra/`.

## Environment variables

Each Lambda function reads its settings from environment variables that the stacks write.

### The query function

The full list of the query function's variables, with defaults, readers and context keys, is `contracts/query-settings.ts`. `infra/retrieval-stack.ts` parses the context with it, `infra/constructs/query-api-construct.ts` writes the variables with it, and `src/compose.ts` reads them with it. The [architecture reference](../system/architecture.md#query-lambda-settings) lists the 28 variables by how each is set, and which are required at cold start.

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

The ingestion functions share 1 list of variable names, `contracts/ingestion-env.ts`. Each importer reads its source settings from the environment, and the 2 rate settings come from the `sourceImport.<source>` setting, which has only these 2 keys. The readers are `gitlabConfig` and `confluenceConfig` in `ingestion/handlers/importer-config.ts`, and `ingestion/handlers/run-import.ts` for `REQUESTS_PER_MINUTE` and `CONCURRENCY`. The importer has no path-prefix setting: it imports every `.md` path in a configured project. The project and space allowlists are not environment variables but the bundled files `allowed-projects.json` and `allowed-spaces.json`, because Lambda environment variables hold 4 KB in total.

## Account settings that no stack creates

3 account-level settings cannot come from a stack, so a person does them by hand. [1. Prepare](prepare.md) and [3. Hand over](hand-over.md) give the steps for production.

1. Bedrock model access in eu-west-1, for the embedding model that `embeddingModelArn` names and for the Claude model behind the `eu.` inference profile.
2. `cdk bootstrap` for the account and Region.
3. The activation of the `project` cost-allocation tag in the Billing console. Without it, the tag-scoped budgets match no spend and never fire.

## Related pages

- [1. Prepare](prepare.md): the Owner answers and the deployment file.
- [Sources and tokens](../sources-and-tokens.md): what each source needs.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
