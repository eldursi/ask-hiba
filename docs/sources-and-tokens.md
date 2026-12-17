# Sources and tokens

This page describes each source, its token and its settings. The steps that set them in production are in the [deployer guide](deployer-guide.md).

We import 2 kinds of source: GitLab repositories, as Markdown files, and Confluence spaces, as pages. There is no Jira source. Each source needs non-secret settings, which we keep as CDK context values, and 1 Secrets Manager secret that holds its token. To add or remove a project or space, we change the setting and deploy again, with no code change.

We index only projects and spaces that every employee can already read, because everyone with access to Backstage can read what is indexed. Every source is closed by default: an unset list means that the source does not run.

## Production needs at least 1 source

The deploy review checks each source, and it refuses a production file without a configured source. The table shows each state and its result.

| Source state | List | Base URL | Review result |
|---|---|---|---|
| Configured | At least 1 entry | The real URL | Accepted |
| Unset (a source you do not use) | Empty | The placeholder URL | Accepted, if the other source is configured |
| Half-configured | At least 1 entry | The placeholder URL | Refused |
| Half-configured | Empty | A real URL | Refused |
| No source at all | Both empty | Both placeholders | Refused |

The review lists every unconfigured field at once. The structure check looks only at the shape of the file, so it exits 0 in each of these states.

| Item | Name |
|---|---|
| The review rule | `assertDeployableProductionConfig` in `infra/deployment-config.ts` |
| The review command | `pnpm run deploy:review --config deployment/production.json` |
| The structure check | `deploy:validate` |

## How the sync flows

Each source has its own importer, which writes changed pages and their metadata files to the corpus bucket under its own prefix. A second machine then indexes what the importer wrote. The sync deletes a removed document and its metadata file from S3, but its old vectors can remain until a successful indexing job. For an urgent removal, use [Withdrawn content](operations.md#withdrawn-content). The [ingestion path, end to end](system/architecture.md#the-ingestion-path-end-to-end) holds the full flow.

Failed imports and failed index jobs send their emails, and the importers have their own alarms. The freshness alarm fires after about 22 hours without a new last complete sync. IndexSource sends no failure email when the job otherwise succeeds but the import was incomplete; the freshness alarm then reports it.

| Item | Name |
|---|---|
| Corpus prefixes | `gitlab/`, `confluence/` |
| Metadata file suffix | `.metadata.json` |
| Schedule hours and poll interval | `SYNC_SCHEDULE_HOURS_UTC`, `SYNC_TIMING.pollInterval` in `infra/constructs/sync-timing.ts` |
| Import machine | `infra/constructs/import-machine.ts` |
| Index machine | `infra/constructs/index-machine.ts` |
| Freshness alarm | `IndexSourceSourceFreshnessAlarm<source>`, window `FRESHNESS_ALARM_WINDOW_HOURS` |

## GitLab

### Add repositories

To import a repository, we put its full path in the GitLab list and deploy. In production the list is `gitlabProjects` in `deployment/production.json`, and the deploy runs through GitLab CI. A dev account sets the same context keys when it deploys from a laptop, as [Update the dev account](deploy-dev-from-a-laptop.md) describes.

- `gitlabProjects` holds full project paths (`group/subgroup/repo`): a JSON list in the production file, a comma-separated list on a dev command line. Empty means GitLab import is off. Setting it also turns the sample-corpus seed off.
- `gitlabBaseUrl` is the root address of the GitLab host. Do not add `/api/v4`, because the code adds it.
- We import only Markdown (`.md`) files, because the Owner chose Markdown only. Each `.md` file becomes 1 citable document.
- The front matter fields `title`, `date` and `identifiers` feed the metadata file. A document is marked deprecated by `status: deprecated` or by `deprecated: true` (`yes` and `1` also count).

To remove a project, take it out of the list and deploy. While GitLab keeps at least 1 other project, the next sync marks the removed documents for removal, and a successful Knowledge Base ingestion job removes their vectors. Removing the last project of a source is not supported, because that deployment has no sync steps for the source and no sync marks its documents. For an urgent removal, follow [Withdrawn content](operations.md#withdrawn-content).

### The GitLab token

- Secret `GitlabToken`, JSON shape `{"token":"glpat-xxxx"}`.
- Use a group or project access token of a service account (a bot user), role Reporter, not a person's token. For several projects, use a group access token on a group that holds all of them.
- Scope `read_api` only.
- `read_repository` is not enough. GitLab limits it to Git over HTTP and the repository files API, and the importer also calls `/projects/:id` and `/repository/tree` ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/)).
- gitlab.com tokens expire after at most 365 days [VERIFY: GitLab documentation, not checked here]. The sync then fails with HTTP 401 until the token is replaced.

### When GitLab content syncs

There is no webhook, so a push is picked up at the next scheduled run. To change the cadence, we edit the schedule hours, and an architecture test then checks that a missed run and the freshness alarm stay within the stale-index threshold.

| Item | Name |
|---|---|
| Schedule hours | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts` |
| The test | `tests/architecture/sync-cadence.architecture.test.ts` |

## Confluence

### Add or remove spaces

To import a space, we put its key in the Confluence list and deploy. In production the list is `confluenceSpaces` in `deployment/production.json`, and the deploy runs through GitLab CI. A dev account sets the same context keys when it deploys from a laptop.

- `confluenceSpaces` holds space keys, the short key in a space URL such as `ENG`, not the space names. Empty means Confluence import is off. It does not change the sample-corpus seed.
- To remove a space, take it out of the list and deploy. The next sync deletes its pages from S3. As for GitLab, removing the last space of the source is not supported.
- `confluenceBaseUrl` depends on the token type. The importer accepts both forms, and the wrong form for the token gives HTTP 401 on every sync.
  - Scoped API token, the default: `https://api.atlassian.com/ex/confluence/<cloudId>`. Read the cloud id with `curl -s https://<site>.atlassian.net/_edge/tenant_info`, which prints `{"cloudId":"<uuid>"}`.
  - Classic API token: `https://<site>.atlassian.net`.
- Pages export as the HTML that Confluence renders (`body-format=export_view`): macros are expanded and links are absolute. Page attachments are not exported.

### The Confluence token

- Secret `ConfluenceToken`, JSON shape `{"email":"svc@you.co","token":"xxxx"}`.
- A service account with read access to exactly the configured spaces.
- A scoped token needs `read:space:confluence` and `read:page:confluence`.
- Create the token at `id.atlassian.com/manage-profile/security/api-tokens`.

## Put a token into its secret

Tokens go only into Secrets Manager. CDK creates both secrets with a random placeholder value, and we replace the value of each source we use after the deploy; the secret of an unused source can stay a placeholder. The procedure, which keeps the token out of shell history and the process list, is the step "Put the tokens into their secrets" in [3. Hand over](deploy/hand-over.md#put-the-tokens-into-their-secrets). To rotate a token, run the same commands again. No deploy is needed.

## Settings that are not tokens

A deploy also reads these context keys. Every key, with its range and default, is in the [configuration reference](deploy/configuration-reference.md).

| Context key | Value | Notes |
|---|---|---|
| `modelArn` | The `eu.` inference-profile ARN | Required on every deploy. CDK copies it into an application inference profile with the tag `project=rag-system`, so the budget sees model spend. Do not create that copy by hand. |
| `dailyCap` | The org-wide question cap per UTC day | Each question that passes the Spend stop check counts, also when the answer is a refusal. |
| `apiProtection` | `none` (default) or `secret-header` | See "Security" below. |
| `env` | `prod` for production | Turns on `RETAIN` and termination protection. The GitLab deploy job sets it. |

The Backstage plugins read their settings from the Backstage configuration, `app-config.yaml`. `rag.apiBaseUrl` is required and holds the `QueryApiEndpoint` output. The backend plugin `@internal/plugin-rag-backend` checks the Backstage sign-in and forwards `/query` and `/feedback`. In API mode `secret-header`, it sends `rag.sharedSecret`, a Backstage secret, as `x-rag-shared-secret`. The install guide is `frontend/packages/backstage-plugin-rag/README.md` in the repository.

## Security

We keep tokens only in Secrets Manager, and the API has 2 modes.

- Mode `none` is the default, which the Owner accepted: `/query` and `/feedback` have no authentication. The [system map](system/system-map.md#access) explains what that means.
- Mode `secret-header` accepts only requests that carry the shared secret the Backstage backend plugin sends.
- There is no IP allowlist and no per-user SSO.
- The org-wide Daily question cap and the Spend stop bound the cost.
- The deploy needs no reranker credential: hybrid search and the optional Rerank step run under the query role's IAM grant.

The decision behind the 2 modes is [ADR-0020](adr/0020-api-protection-none-or-secret-header.md).

## Related pages

- [3. Hand over](deploy/hand-over.md): the steps after the deploy.
- [Configuration reference](deploy/configuration-reference.md): every setting, with its range and default.
- [Deployer guide](deployer-guide.md): the entry page of Deploy.

All pages: [docs home](index.md).
