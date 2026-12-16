# Sources and tokens

> This page describes each source (GitLab and Confluence), its token and its settings. The deploy steps are in the [deployer guide](deployer-guide.md).

We import 2 kinds of source: GitLab repositories (Markdown files) and Confluence spaces (pages). There is no Jira source.
Each source needs non-secret settings, which we keep as CDK context values, and 1 Secrets Manager secret that holds its token.
To add or remove a project or space, we change the setting and redeploy. No code changes.

> Index only projects and spaces that every employee can already read. Every source is closed by
> default: an unset list means that source does not run (ADR-0010). Everyone with access to Backstage can read what is indexed.

## Production needs at least 1 source

The deploy review checks each source. The table shows each state and its result.

| Source state | List | Base URL | Review result |
|---|---|---|---|
| Configured | At least 1 entry | The real URL | Accepted |
| Unset (a source you do not use) | Empty | The placeholder URL | Accepted, if the other source is configured |
| Half-configured | At least 1 entry | The placeholder URL | Refused |
| Half-configured | Empty | A real URL | Refused |
| No source at all | Both empty | Both placeholders | Refused |

The review lists every unconfigured field at once. The structure check looks only at the shape of the file, so it exits 0 here.

Where it lives: the rule is `assertDeployableProductionConfig` (`infra/deployment-config.ts`). Run the review with
`pnpm run deploy:review --config deployment/production.json`. The structure check is `deploy:validate`.

## How the sync flows

Each source has its own importer, which writes changed pages and their metadata files to the corpus bucket under its own prefix. A second machine then indexes what the importer wrote. The [ingestion path, end to end](system/architecture.md#the-ingestion-path-end-to-end) holds the full flow, and the [sync machine diagrams](system/diagrams.md#6-sync-machines-state-by-state) hold the states. The sync deletes a removed document and its metadata file from S3, and its old vectors can remain until a successful indexing job. For urgent removal, use the [urgent removal procedure](RUNBOOK.md#withdrawn-content).

Where it lives:

| Item | Name |
|---|---|
| Corpus prefixes | `gitlab/`, `confluence/` |
| Metadata file suffix | `.metadata.json` |
| Schedule hours and poll interval | `SYNC_SCHEDULE_HOURS_UTC`, `SYNC_TIMING.pollInterval` in `infra/constructs/sync-timing.ts` |
| Import machine | `infra/constructs/import-source-construct.ts` |
| Index machine | `infra/constructs/index-source-construct.ts` |
| Freshness alarm | `IndexSourceSourceFreshnessAlarm<source>`, window `FRESHNESS_ALARM_WINDOW_HOURS` |

Failed imports and failed index jobs send their emails, and the importers have their own alarms. The freshness alarm fires after about 22 hours without a new last complete sync. IndexSource sends no failure email when the job otherwise succeeds and the import was incomplete: [Index age and sync results](RUNBOOK.md#index-age-and-sync-results) explains that case.

---

## GitLab

### Add repositories

To import a repository, we put its full path in the GitLab list and deploy. Production uses the deploy file and the company pipeline, and a dev account can deploy from a laptop.

- Production: set `gitlabProjects` (a JSON list) and `gitlabBaseUrl` in `deployment/production.json`,
  then deploy through GitLab CI (sections 3 and 4 of the [deployer guide](deployer-guide.md)).
- Dev account only, from a laptop ([deploy from a laptop](deploy-dev-from-a-laptop.md)). Add these 2 lines to the
  `$CTX` array from that guide, then run `./scripts/deploy-dev.sh $CTX` to preview and `./scripts/deploy-dev.sh --deploy $CTX` to deploy.
  Each deploy replaces the whole configuration, as [Deploy](deploy-dev-from-a-laptop.md#deploy) explains.

```bash
  --context gitlabProjects=platform/handbook,team-x/runbooks
  --context gitlabBaseUrl=https://gitlab.your-company.com   # omit for gitlab.com
```

- `gitlabProjects` is a comma-separated list of full project paths (`group/subgroup/repo`). Empty means
  GitLab import is off. Setting it also turns the sample-corpus seed off.
- `gitlabBaseUrl` is the root address of the GitLab host. Do not add `/api/v4`, because the code adds it.
- We import only Markdown (`.md`) files, because the owner chose Markdown only. Each `.md` file becomes
  1 citable document.
- Front matter `title`, `date`, `status: deprecated` and `identifiers` feed the metadata file.

### The GitLab token

- Secret `GitlabToken`, JSON shape `{"token":"glpat-xxxx"}`.
- Use a group or project access token of a service account (a bot user), role Reporter, not a person's token.
  For several projects, use a group access token on a group that holds all of them.
- Scope **`read_api`** only.
- `read_repository` is not enough. GitLab limits it to Git-over-HTTP and the repository files API, and the importer also calls `/projects/:id` and `/repository/tree`
  ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/)).
- gitlab.com tokens expire after at most 365 days. The sync then fails with HTTP 401 until the token is replaced.

### When GitLab content syncs

There is no webhook. A push is picked up at the next scheduled run ([sync times](system/architecture.md#the-ingestion-path-end-to-end)).
To change the cadence, we edit the schedule hours, and an architecture test then checks that a missed run and the freshness alarm stay within the stale-index threshold.

Where it lives: `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts`; the test is `tests/architecture/sync-cadence.architecture.test.ts`.

---

## Confluence

### Add or remove spaces

- Production: set `confluenceSpaces` (a JSON list) and `confluenceBaseUrl` in `deployment/production.json`,
  then deploy through GitLab CI (sections 3 and 4 of the [deployer guide](deployer-guide.md)).
- Dev account only, from a laptop. Add these 2 lines to the `$CTX` array from the
  [laptop guide](deploy-dev-from-a-laptop.md), then run `./scripts/deploy-dev.sh $CTX` to preview and `./scripts/deploy-dev.sh --deploy $CTX` to deploy.
  Each deploy replaces the whole configuration, as [Deploy](deploy-dev-from-a-laptop.md#deploy) explains.

```bash
  --context confluenceBaseUrl=https://api.atlassian.com/ex/confluence/<cloudId>
  --context confluenceSpaces=ENG,OPS,SEC        # space KEYS, not names
```

- `confluenceSpaces` is a comma-separated list of space keys (the short key in a space URL, for example `ENG`).
  Empty means Confluence import is off. It does not change the sample-corpus seed.
- To remove a space, take it out of the list and redeploy. The next sync deletes its pages from S3.
- `confluenceBaseUrl` depends on the token type. The importer accepts both forms, and the wrong form for the token gives HTTP 401 on every sync:
  - Scoped API token (the default): `https://api.atlassian.com/ex/confluence/<cloudId>`. Read the cloud id
    with `curl -s https://<site>.atlassian.net/_edge/tenant_info`, which prints `{"cloudId":"<uuid>"}`.
  - Classic API token: `https://<site>.atlassian.net`.
- Pages export as the HTML that Confluence renders (`body-format=export_view`): macros are expanded and
  links are absolute. Page attachments are not exported.

### The Confluence token

- Secret `ConfluenceToken`, JSON shape `{"email":"svc@you.co","token":"xxxx"}`.
- A service account with read access to exactly the configured spaces.
- A scoped token needs `read:space:confluence` and `read:page:confluence`.
- Create the token at `id.atlassian.com/manage-profile/security/api-tokens`.

---

## Put a token into its secret

Tokens go only into Secrets Manager. Never put a token in `deployment/production.json`, `cdk.json`, a
context value, Git, a CI artifact or shell history. CDK creates both secrets with a random placeholder
value, and we replace the value of each source we use after the deploy. The secret of an unused source can
stay a placeholder.

> Do not pass the token as a command-line argument: `--secret-string '{"token":"glpat-..."}'` writes it
> into shell history and shows it in `ps` while the call runs. Read it with `read -r` while `stty -echo` hides the input, into a
> file that `umask 077` makes private, and pass `file://`.

The block works in zsh and in bash. In zsh, `read -p` reads from a coprocess, so the block uses `stty -echo` and `read -r` instead.

```bash
GITLAB_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'GitlabToken')].PhysicalResourceId" --output text)

umask 077                                  # the file below is readable only by you
printf 'GitLab token (input hidden): ' >&2
stty -echo; IFS= read -r TOKEN; stty echo; echo >&2
(set -o noclobber; printf '{"token":"%s"}' "$TOKEN" > gl.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$GITLAB_SECRET" --secret-string file://gl.json && \
rm -P gl.json                              # macOS; use `shred -u` on Linux and in CloudShell

CONF_SECRET=$(aws cloudformation describe-stack-resources --stack-name RagIngestionStack --region eu-west-1 \
  --query "StackResources[?contains(LogicalResourceId,'ConfluenceToken')].PhysicalResourceId" --output text)

printf 'Confluence token (input hidden): ' >&2
stty -echo; IFS= read -r TOKEN; stty echo; echo >&2
(set -o noclobber; printf '{"email":"svc@you.co","token":"%s"}' "$TOKEN" > cf.json ) && unset TOKEN && \
  aws secretsmanager put-secret-value --region eu-west-1 --secret-id "$CONF_SECRET" --secret-string file://cf.json && \
rm -P cf.json                              # macOS; use `shred -u` on Linux and in CloudShell
```

Replace `svc@you.co` with the email of the Confluence service account. The shell refuses to overwrite an
existing token file. If that happens, stop and inspect the existing file before removing it and retrying.
Each `put-secret-value` prints a `VersionId`. If a command fails or you interrupt it, run `stty echo` to show typed input again, remove the temporary
file and unset `TOKEN` before retrying.
To rotate a token, run the same commands again: no redeploy.

---

## Settings that are not tokens

The table lists the other context keys that a deploy reads.

| Context key | Value | Notes |
|---|---|---|
| `modelArn` | the `eu.` inference-profile ARN | Required on every deploy. CDK copies it into an application inference profile with the tag `project=rag-system`, so the budget sees model spend. Do not create that copy by hand. |
| `gitlabProjects`, `gitlabBaseUrl` | see GitLab above | |
| `confluenceSpaces`, `confluenceBaseUrl` | see Confluence above | |
| `dailyCap` | the org-wide question cap per UTC day | Values: the [deployer guide](deployer-guide.md), "The file, filled". Each question that passes the Spend stop check counts, also when the answer is a refusal. |
| `apiProtection` | `none` (default) or `secret-header` | See below. |
| `env` | `prod` for production | Turns on `RETAIN` and termination protection. Set by the GitLab deploy job. |

Every query Lambda setting, with the context key that sets it, is in
`contracts/query-settings.ts`.

### Frontend settings

The Backstage plugins read their settings from the Backstage configuration.

| Where | Value |
|---|---|
| Backstage plugins | `app-config.yaml`: `rag.apiBaseUrl` (required) is the `QueryApiEndpoint` output. The backend plugin `@internal/plugin-rag-backend` checks the Backstage sign-in and forwards `/query` and `/feedback`. `rag.sharedSecret` (a Backstage secret) is sent as `x-rag-shared-secret` in API mode `secret-header`. Install guide: `frontend/packages/backstage-plugin-rag/README.md` (in the repository, not on this site). |

## Sizing and long lists

This section is reference material for the Deployer. It gives the size limits of a run and of the project and space lists.

### Sizing: what 1 run covers

- ImportSource starts 1 child execution per project or space. Step Functions starts the next one when a child ends.
  The concurrency setting decides how many run at once.
- Each child loops an importer call of up to 15 minutes, which is the Lambda maximum. The importer returns `more`, `retry`,
  `complete` or `failed`.
- There is no round cap. The 12-hour timeout of ImportSource bounds a run. The AWS limit of 25,000 events per execution history is a second limit.
- The rate limits are settings, not measured numbers: 200 requests per minute for GitLab and 300 for Confluence.
  The `RAG_INGEST_SCOPE_DONE` log lines give the real numbers per project or space after the first run [VERIFY: needs a real GitLab or Confluence sync; the dev importer logs of the 14 days checked hold no such line].
- Only changed documents are read. After the first sync, an unchanged project or space costs few calls.
- The list size does not bound the run, because each child execution has its own history. Synth refuses a list whose
  state data passes 200,000 bytes (see "Long project and space lists").
- The schedules are off until the sync switch is `true`. Turn it on only after a manual
  sync with real tokens completes.

When a run takes too long, saved progress survives, but the source stays busy for a while. ImportSource times out after 12 hours. [When the next import can run](system/failure-modes.md#when-the-next-import-can-run) gives the lock timings. A first import loses about 1 day per timeout.

To resume sooner than the next scheduled run, start ImportSource by hand, once per source. A source that another
run owns is skipped. IndexSource then runs as `<source>-<name>`.

```bash
aws stepfunctions start-execution --state-machine-arn "$SM" --name "<name>" --input '{"source":"gitlab"}'
```

Where it lives: `sourceImport.<source>.concurrency` (default 1, at most 40) and `requestsPerMinute` set the concurrency and the rate limits. `syncSchedulesEnabled` is the sync switch.

#### When an importer call times out

The importer saves a state file after every batch of 25 documents.
The importer alarm warns at 840 s of the 900 s timeout. The diagram shows what happens after a timeout.

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30}}}%%
flowchart TD
  T1["1 importer call times out"] --> T2["The child returns unsafe writes<br/>(ReturnUnsafeWrites)"]
  T2 --> CL["ImportSafe? sees unsafe,<br/>cleanup does not run"]
  CL --> T3["The parent marks draining,<br/>waits 960 s and releases"]
  T3 --> T4["1 email, ImportFailed,<br/>no index request"]
  T4 --> T5["The next run goes on<br/>from the state files"]
  CL -.-> M["MarkDraining fails: 1 email, no release,<br/>the source stays owned until expiry plus 960 s"]

  classDef warn fill:#f0c24b33,stroke:#b07d00,stroke-width:2px
  class T2 warn
```

Where it lives: the state file is `ingestion-state/<source>/<URL-encoded project or space>.json`. The alarms are `GitLabImportDurationAlarm` and `ConfluenceImportDurationAlarm`.

### Long project and space lists

- Where the lists live: only in the production deploy file. The checked-in file keeps placeholder lists, and the real lists stay in the copy that the company pipeline deploys.
- How they reach the Lambda: a Lambda allows 4 KB of environment variables in total, and a long list is far larger.
  The production deploy passes each list as 1 `--context` value, with no shell. CDK writes it
  into the importer package as a file, and the importer reads the file when it starts.
- A change needs a redeploy: the list is part of the deployed code. The next sync uses the new list
  and deletes the documents of a removed project or space from S3.
- A bad list stops the sync, not the index: a missing, empty or malformed file makes the importer fail
  when it starts, and an importer errors alarm fires. The importer never falls back to "index everything".

Where it lives: the list is `gitlabProjects` or `confluenceSpaces` in `deployment/production.json`. The script `deploy:production` passes it through `contextArguments` (`infra/deployment-config.ts`).
The importer file is `allowed-projects.json` or `allowed-spaces.json`. The alarms are `GitLabImportErrorsAlarm` and `ConfluenceImportErrorsAlarm`.

The table shows which list sizes fit.

| List size | Fits? | Source |
|---|---|---|
| 880 GitLab paths of 48 characters | Yes. State data is 4,096 + 2 x 44,881 + 120 x 880 = 199,458 bytes, under 200,000. | `checkImportPayload` (`infra/constructs/sync-timing.ts`) |
| 960 GitLab paths of 48 characters | No. State data is about 217,000 bytes, so synth refuses it. A list of 960 paths fits only when the paths average 39 characters or less. | `infra/constructs/source-import-construct.test.ts` uses short names |
| About 2,500 project paths | No. The state data limit applies first. The limit of 1 command-line argument, about 128 KB on Linux, applies later. Linux limits 1 argument to 32 pages (`MAX_ARG_STRLEN`), 128 KiB with 4 KiB pages (Linux man page execve(2), https://man7.org/linux/man-pages/man2/execve.2.html). | - |

The estimate is `4096 + 2 x (list bytes) + 120 x (entries)`. If synth refuses a list, stop and report.

To count and size a list before a deploy (no AWS call):

```bash
jq '.context.gitlabProjects | length' deployment/production.json
jq -r '.context.gitlabProjects | join(",")' deployment/production.json | wc -c
jq '.context.gitlabProjects | 4096 + 2 * (tojson | utf8bytelength) + 120 * length' deployment/production.json
```

The third command prints the estimate. It must be 200,000 or less. Use `.context.confluenceSpaces` for Confluence.

## Security posture

We keep tokens only in Secrets Manager, and the API has 2 modes.

- API mode `none` is the owner-accepted default (ADR-0019): `/query` and `/feedback` have no
  authentication ([what that means](system/system-map.md#read-this-first-access-and-status)).
- Mode `secret-header` (ADR-0020) accepts only requests that carry the shared secret the Backstage backend plugin sends.
- There is no IP allowlist and no per-user SSO.
- The org-wide daily question cap and the Spend stop bound cost (see the [operations runbook](RUNBOOK.md)).
- The deploy needs no reranker credential: hybrid search and the optional Rerank step
  run under the query role's IAM grant.

All pages: [docs home](index.md).
