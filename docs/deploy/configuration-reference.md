# Configuration reference

Look up the range and default of every key of `deployment/production.json`, every other CDK context key, the environment variables of each Lambda function and the secrets below.

## The production file

`deployment/production.json` is the checked-in, non-secret configuration for the 2 stacks, `AskHibaIngestionStack` and `AskHibaRetrievalStack`. The checked-in file holds placeholders for the destination account and the sources. The structure check accepts them. The review and the deploy refuse the required placeholders and half-configured sources before they call CDK. A source that is not used keeps its empty list and its placeholder URL while the other source is configured.

Never put a credential in the file. The structure check refuses any key whose name contains `secret`, `token`, `password`, `credential` or `private key`. It also refuses an unknown key, a missing required key and a value outside its range, with an error that names the key.

### Top-level keys

All 6 are required, and each has one allowed value or form.

| Key | Value |
|---|---|
| `schemaVersion` | `2` |
| `environment` | `"prod"` |
| `expectedAccountId` | The 12-digit id of the destination account, for example `"123456789012"`. The deploy jobs refuse to run in another account. The placeholder `000000000000` fails the review. |
| `region` | `"eu-west-1"` |
| `targetStacks` | `["AskHibaIngestionStack", "AskHibaRetrievalStack"]`, in that order |
| `context` | The object with the keys below |

### Required context keys

Each key must be in the file. A list can be empty where the table says so.

| Key | What it does | Example |
|---|---|---|
| `modelArn` | The answer model: an `eu.` system inference profile, or a tagged application inference profile, in eu-west-1. A placeholder that contains `replace-me` fails the review. | `"arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0"` |
| `embeddingModelArn` | The Knowledge Base embedding model: a foundation-model ARN in eu-west-1 whose output has 1024 dimensions. There is no default in the code. It cannot change in place: a change replaces the Knowledge Base, and every document must be indexed again. | `"arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0"` |
| `dailyCap` | The org-wide number of questions per UTC day. Each question that passes the Spend stop check counts, including when it ends in a Refusal. A positive integer. | `125` |
| `allowedOrigins` | Browser origins that can call the API directly. Keep it empty: Backstage calls the API from its backend. | `[]` |
| `gitlabProjects` | Full GitLab project paths to import. Empty when GitLab is not a source. | `["acme/platform/handbook"]` |
| `gitlabBaseUrl` | The root `https` address of the GitLab host, without `/api/v4`. The placeholder `https://gitlab.example.invalid/replace-me` marks GitLab as not a source. | `"https://gitlab.com"` |
| `confluenceSpaces` | Confluence space keys to import. Empty when Confluence is not a source. | `["ENG", "OPS"]` |
| `confluenceBaseUrl` | The Confluence address for the token type: the gateway form for a scoped token, the site form for a classic token. The placeholder `https://example.atlassian.net` marks Confluence as not a source. | `"https://api.atlassian.com/ex/confluence/<cloud id>"` |
| `groundingThreshold` | The grounding score below which an answer is refused ([Answering](../system/answering.md#the-question-path-end-to-end)). More than 0, at most 1. | `0.6` |
| `numberOfResults` | Passages retrieved per question ([Answering](../system/answering.md#the-question-path-end-to-end)). An integer from 1 to 100. | `12` |
| `suppressDeprecated` | `true` leaves documents marked deprecated out of the search ([Importing and indexing](../system/importing-and-indexing.md#how-a-document-becomes-a-retrievable-chunk)). | `true` |
| `opsAlertEmail` | The email address that `OpsAlerts` sends alarms, sync failure emails and thumbs-down reports to. A `.invalid` or `replace-me` address fails the review. | `"ask-hiba-ops@acme.com"` |

A deploy without the production file, such as a dev deploy, can leave out some of these keys, and the code default then applies. The context keys `rerankCandidates` and `passagesToModel` are not in the production file and apply only with a reranker. The production file sets a reranker (`rerankerModelArn`), so they apply there with their code defaults.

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
| `docsSite` | `false` | `true` serves public documentation under the query API from a private S3 bucket. Both production jobs need the built site artifact. |
| `conversationWindowTurns` | 6 | How many of the latest questions and answers a follow-up conversation keeps and sends to the model, from 1 to 20 ([Answering](../system/answering.md#the-question-path-end-to-end)). Each extra question and answer goes into 2 model calls per follow-up ([Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). |
| `monthlyBudgetUsd` | 84 | The tag-scoped monthly budget, a positive integer ([Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). It alerts the ops topic at 50 % and 80 % actual and 100 % forecast, and sets the Spend stop at 100 % actual. |
| `dailyBudgetUsd` | 20 | The tag-scoped daily budget, a positive integer ([Cost](../system/cost.md#daily-question-cap-spend-stop-and-monthly-budget)). Alert only. |
| `refusalAlarmCount` | 3 | The number of refused questions within the window that sends the refusals alarm email, however many questions were answered ([Alarms](../RUNBOOK.md)). A whole number from 1 to 100. Example: `5`. |
| `refusalAlarmMinutes` | 15 | The length of that window in minutes. A whole number from 1 to 1440. Example: `30`. |
| `organizationManagementAccount` | `false` | `true` only in the AWS Organizations management account: the anomaly monitor then watches the `project` tag. Otherwise it watches AWS services. |
| `anomalyMonitorArn` | unset | The account's existing Cost Anomaly monitor for AWS services (`arn:aws:ce::<12 digits>:anomalymonitor/<uuid>`). An account holds only one. When such a monitor already exists and this key is unset, the deploy fails with "Limit exceeded". |
| `syncSchedulesEnabled` | `false` | `true` turns on a schedule for each configured source to start `ImportSource` ([Importing and indexing](../system/importing-and-indexing.md#how-the-sync-keeps-the-index-up-to-date)). Leave it off until a manual sync with the real tokens completes. |
| `sourceImport` | unset | The import rate and concurrency per source. See "Import rate and concurrency" below. Example: `{"gitlab": {"concurrency": 3}}`. |
| `nonAnswerCheckModelArn` | `modelArn` | A cheaper model for the yes or no Non-answer check and the follow-up rewrite ([Answering](../system/answering.md#the-question-path-end-to-end)), in the same form as `modelArn`. A different model gets its own tagged copy. |
| `generationTemperature` | 0.2 | The answer model temperature, from 0 to 1 ([Answering](../system/answering.md#the-question-path-end-to-end)). |
| `generationMaxOutput` | 800 | The most output tokens of a single answer, from 64 to 4096 ([Answering](../system/answering.md#the-question-path-end-to-end)). The deploy passes it as the CDK context `generationMaxTokens`. |
| `indexWarnAfterHours` | 48 | The index age in hours after which an answer reports the index as stale ([Answering](../system/answering.md#what-the-reader-sees)). A positive integer. |
| `rerankerModelArn` | unset in the code; `deployment/production.json` and dev (`cdk.json`) set Cohere Rerank 3.5, `cohere.rerank-v3-5:0` | A foundation-model ARN in eu-central-1, the only EU Region with Rerank ([Answering](../system/answering.md#the-question-path-end-to-end)). When set, it adds a Rerank step, which sends the question and the retrieved passages to eu-central-1. The synth, a production configuration and the model Region checks (`deploy:review` and `scripts/deploy-dev.sh`) refuse any other Region, including the other EU Regions. The step needs no credential, because it runs under the query role's IAM grant. |
| `guardrailTier` | `classic` | `standard` puts the input-output guardrail on the Standard tier, through the EU guardrail profile `eu.guardrail.v1:0`, so its check can run in another EU Region ([Answering](../system/answering.md#the-question-path-end-to-end)). The grounding guardrail is always Standard. |

### API access

The AWS API accepts requests without credentials. [API access](../system/answering.md#api-access) describes the risks while a separate ticket decides authentication.

### Backstage settings

The settings are `askHiba.apiBaseUrl` (required, the `QueryApiEndpoint` output) and `askHiba.timeoutMs` (optional). The plugin README, `frontend/packages/backstage-plugin-ask-hiba/README.md`, holds the settings and the install steps.

### Import rate and concurrency

The key `sourceImport` sets, per source (`gitlab`, `confluence`), how fast the importer calls the source and how many importer calls run at once. Each importer call gets `requestsPerMinute / concurrency`, so a higher concurrency does not raise the rate of the source. The default rates are settings, not measured numbers.

CDK synth refuses a concurrency at which a batch of 25 documents would take longer than the 60 s margin before the duration alarm fires: `requestsPerMinute` must be at least 50 x `concurrency` for GitLab (2 requests per file) and 25 x `concurrency` for Confluence, and `concurrency` cannot exceed 40. Each refusal names the setting.

| Source | Default `requestsPerMinute` | Default `concurrency` | Rate needed per unit of concurrency | Highest `concurrency` at the default rate |
|---|---|---|---|---|
| GitLab | 200 | 1 | 50 | 4 |
| Confluence | 300 | 1 | 25 | 12 |

The concurrency is also the importer's reserved Lambda concurrency. Therefore the account limit must be at least 20 + both `concurrency` values + 100, as the Lambda concurrency check in [1. Prepare](prepare.md#check-the-aws-account) shows.

## Sizing and long lists

A Sync and the project and space lists have size limits, and the rule is simple: if synth refuses a list, stop and report.

### What one run covers

`ImportSource` starts one child execution per project or space (`concurrency` at a time), looping 15-minute importer calls with no call cap until the 12-hour machine timeout or the 25,000-event history limit. To see those limits in detail, read [Limits and trade-offs](../system/sync-reference.md#limits-and-trade-offs). Only changed documents are read, and saved progress in each scope's state file survives a timeout, as [When the next import can run](../system/failure-modes-document-path.md#when-the-next-import-can-run) and [How a source run ends](../system/failure-modes-document-path.md#how-a-source-run-ends) describe. When `ImportSource` times out, the source stays locked for about 12 h 46 min and the schedules run at 03:00 and 12:00 UTC, so a first import loses about 1 day per timeout. To resume sooner than the next scheduled run, start `ImportSource` by hand once per source, as [Run the first sync](hand-over.md#run-the-first-sync) shows.

??? example "What happens when an importer call times out"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
    flowchart TD
      T1["An importer call times out"] --> T2["The run for the project or space<br/>returns unsafe writes (ReturnUnsafeWrites)"]
      T2 --> CL["ImportSafe? sees unsafe,<br/>cleanup does not run"]
      CL --> T3["ImportSource marks the lock as draining,<br/>waits 960 s and releases"]
      T3 --> T4["One email, ImportFailed,<br/>no index request"]
      T4 --> T5["The next run goes on<br/>from the state files"]
      CL -.-> M["MarkLockDraining fails: one email, no release,<br/>the source stays locked until the lock expiry plus 960 s"]

      classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
      class T2 warn
    ```


### Long project and space lists

The lists live only in the production deploy file. CDK bundles each list into the importer package as `allowed-projects.json` or `allowed-spaces.json` (bypassing the 4 KB Lambda environment-variable limit), so a list change requires a redeploy. A missing or malformed file fails the importer at start-up (`GitLabImportErrorsAlarm` or `ConfluenceImportErrorsAlarm`) and never falls back to indexing everything.

Synth refuses a list when Step Functions state data passes 200,000 bytes (about 1,145 GitLab paths of 48 characters).

??? note "State-data byte estimate and sizing commands"

    The estimate is `4096 + (list bytes) + 120 x (entries)`:

    | List size | Fits? |
    |---|---|
    | 960 GitLab paths of 48 characters | Yes (168,257 bytes). |
    | 1,145 GitLab paths of 48 characters | Yes (199,892 bytes). 1,146 paths pass 200,000 and synth refuses them. |
    | About 2,500 project paths | No. The state data limit applies before the Linux ~128 KiB single-argument limit ([execve(2)](https://man7.org/linux/man-pages/man2/execve.2.html)). |

    To size a list locally with no AWS call (use `.context.confluenceSpaces` for Confluence):

    ```bash
    jq '.context.gitlabProjects | length' deployment/production.json
    jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
    jq '.context.gitlabProjects | 4096 + (tojson | utf8bytelength) + 120 * length' deployment/production.json
    ```

    The third command must print 200,000 or less.

## Secrets

We keep every token in Secrets Manager and none in the configuration. No value, token, ARN or account id belongs in this repository, so the table lists names only.

| Logical id | Stack | Holds |
|---|---|---|
| `GitlabToken` | `AskHibaIngestionStack` | The GitLab token, filled after the deploy. A dev deploy with the source mock has no token secrets. |
| `ConfluenceToken` | `AskHibaIngestionStack` | The Confluence service account email and token, filled after the deploy |

## Context keys outside the production file

A deploy re-supplies each context key with `--context key=value`, because CDK does not remember them. The production deploy builds them from `deployment/production.json`, and a dev deploy passes them by hand. The tables above list the keys of the production file. The keys below are not in that file: the production deploy job sets `env` itself, and the others apply to code defaults, dev deploys or optional stacks.

| Key | What it does |
|---|---|
| `env` | `prod` turns on `RETAIN` and termination protection. The production deploy job sets it. |
| `generationMaxTokens` | The CDK name of `generationMaxOutput`. |
| `nonAnswerCheck` | `on` (default) or `off`: whether the Non-answer check runs. |
| `rerankCandidates`, `passagesToModel` | The Rerank sizes, which apply only with a reranker (see the code defaults above). |
| `evalSchedule` | An EventBridge schedule expression, for example `rate(1 day)`, for a scheduled Evaluation run through `/query`. Each run asks every evaluation case, so it can spend the whole Daily question cap. Unset means no schedule. |
| `invocationLogging` | `on` or `off`: Bedrock model invocation logging. Only a dev deploy sets it. |
| `deploymentName` | A dev branch copy. A suffix of at most 16 characters (lower case letters, digits, single hyphens; a hash is added when the name changes) that every fixed physical name gets, as [One copy per branch](../deploy-dev-from-a-laptop.md#one-copy-per-branch) lists. `./scripts/deploy-dev.sh` sets it from the git branch. Unset, every name stays as it is. The production deploy never sets it, and the production templates do not change. |
| `sourceMock`, `sourceMockLatencyMs`, `sourceMockRetryAfterSeconds`, `sourceMockSlowGitlab` | The dev source mock. |

To find where the code reads the query keys and the other keys, read the [Code page](../system/code.md#query-lambda-settings).

## What is fixed in the code

These values have no configuration key. Changing one takes a code change, and the table says what must follow it.

| Value | Where it lives | What a change takes |
|---|---|---|
| Sync times 03:00 and 12:00 UTC (`SYNC_SCHEDULE_HOURS_UTC`) | `infra/constructs/sync-timing.ts` | A code change and a deploy |
| Audit log retention, 1 month | `infra/retrieval-stack.ts` (`RetentionDays.ONE_MONTH`) | A code change and a deploy |
| Guardrail content filters (sexual, hate, violence, insults, misconduct) and the prompt-attack filter | `infra/constructs/query-guardrails.ts` | A code change and a deploy |
| Personal data masked in answers: address, password, AWS access key, AWS secret key, card number, UK National Insurance number | `infra/constructs/query-guardrails.ts` | A code change and a deploy |
| Refusal texts "I couldn't find an answer to this in the docs." and "I can't help with this request." | `src/modules/answering/answer-policy.ts` | A code change and a deploy |
| Region `eu-west-1` for the stacks, and `eu-central-1` for Rerank | `infra/config.ts`, `contracts/runtime-constants.ts` | A code change and a deploy |
| Chunking: semantic, 512 tokens, buffer 1, breakpoint 95 | `infra/constructs/s3-vectors-kb-construct.ts` | A code change and rebuilding the index. It cannot change in place; see "Cannot change in place" in `AGENTS.md`. |
| The citation check: an answer without a citation that resolves to a retrieved passage is a Refusal | `src/modules/answering/answer-policy.ts` | A code change and a deploy |

## Environment variables

Each Lambda function reads its settings from environment variables that the stacks write.

### The query function

The query function reads 26 environment variables. The retrieval stack takes the settings from the CDK context and writes them as the variables of the function. To see how each variable is set, and which ones the function needs when it starts from a new instance (a cold start), read the [Code page](../system/code.md#query-lambda-settings).

### The other functions and scripts

| Reader | Variables |
|---|---|
| Budget watcher | `SYSTEM_STATE_TABLE_NAME`, `BUDGET_TOPIC_ARN`, `EXPECTED_ACCOUNT_ID` |
| GitLab importer | `S3_BUCKET`, `GITLAB_BASE_URL`, `GITLAB_TOKEN_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION` |
| Confluence importer | `S3_BUCKET`, `CONFLUENCE_BASE_URL`, `CONFLUENCE_SECRET_ARN`, `SOURCE_NAME`, `SYSTEM_STATE_TABLE_NAME`, `REQUESTS_PER_MINUTE`, `CONCURRENCY`, `AWS_REGION` |
| Cleanup function | `SOURCE_NAME`, `S3_BUCKET`, `SYSTEM_STATE_TABLE_NAME` |
| Index acceptance and finalisation functions | `DATA_SOURCES`, `SYSTEM_STATE_TABLE_NAME`, `KNOWLEDGE_BASE_ID`, `IMPORT_OWNERSHIP_SECONDS`, `INDEX_OWNERSHIP_SECONDS`, `DRAIN_SECONDS`, `METRIC_NAMESPACE`, `METRIC_NAME` |
| Queue consumer | `STATE_MACHINE_ARN` |
| Scheduled evaluation runner | `ASK_HIBA_BASE_URL`, `AUDIT_LOG_GROUP` |
| `scripts/deploy-dev.sh` | `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `REGION`, `MODEL_ARN`, `MODEL_PROFILE_ID`, `EMBEDDING_MODEL_ARN`, `NON_ANSWER_CHECK_MODEL_ARN`, `EXPECTED_ACCOUNT_ID`, `OPS_ALERT_EMAIL`, `ANOMALY_MONITOR_ARN`, `ORGANIZATION_MANAGEMENT_ACCOUNT`, `CHECKS_SKIP_MODEL_PROBE`, `DEPLOY_STACKS`, `DEPLOYMENT_NAME` |
| `scripts/quick-check.mjs` | `ASK_HIBA_BASE_URL`, `ASK_HIBA_QUICK_CHECK_GROUNDED_Q`, `ASK_HIBA_QUICK_CHECK_OUT_OF_CORPUS_Q` |
| `pnpm run eval:draft` | `DRAFT_MODEL_ARN` |
| `pnpm run eval:live` | `ASK_HIBA_BASE_URL`, `ASK_HIBA_AUDIT_LOG_GROUP`, `EVAL_OBSERVATIONS_OUT` |

Each importer reads its source settings from the environment, and the 2 rate settings come from the `sourceImport.<source>` setting, which has only these 2 keys. The importer has no path-prefix setting: it imports every `.md` path in a configured project. Lambda environment variables hold 4 KB in total, so the project and space allowlists are bundled files.

## Endpoint discovery

The retrieval stack publishes standard String parameters. The Backstage owner reads the query parameter and supplies its URL value as `askHiba.apiBaseUrl`; the plugin does not resolve SSM names. Development branch copies append their deployment suffix to each parameter name.

| Parameter | Value | Availability |
|---|---|---|
| `/ask-hiba/query-api-url` | `https://<id>.execute-api.eu-west-1.amazonaws.com/prod/` | Every retrieval deploy |
| `/ask-hiba/docs-url` | `<api-url>docs/index.html` | With `docsSite=true` |

The generated `QueryApiEndpoint` stack output remains available, and `DocsUrl` contains the documentation URL when enabled. Standard parameter storage and default-throughput access have no additional charge; higher-throughput access has separate charges.
