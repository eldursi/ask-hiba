# Sources and tokens

We import 2 kinds of source, GitLab repositories as Markdown files and Confluence spaces as pages, and there is no Jira source. Each source needs non-secret settings, which we keep as CDK context values, and a Secrets Manager secret that holds its token. To add or remove a project or space, we change the setting and deploy again, with no code change. The [deployer guide](deployer-guide.md) gives the production steps, including [Add a project or a space](deploy/deploy.md#add-a-project-or-a-space).

We index only projects and spaces that every employee can already read, because everyone with access to Backstage can read what is indexed. Every source is closed by default: an unset list means that the source does not run.

## Production needs at least 1 source

The deploy review checks each source and refuses a production file without a configured source. The placeholder URL is the base URL value the file holds until a real one is set. Each source is in one of these states:

| Source state | List | Base URL | Review result |
|---|---|---|---|
| Configured | At least 1 entry | The real URL | Accepted |
| Unset (a source that is not used) | Empty | The placeholder URL | Accepted, if the other source is configured |
| Half-configured | At least 1 entry | The placeholder URL | Refused |
| Half-configured | Empty | A real URL | Refused |
| No source at all | Both empty | Both placeholders | Refused |

The review lists every unconfigured field at once. A separate structure check, which only validates the shape of the file, passes in each of these states.

| Item | Name |
|---|---|
| The review rule | `assertDeployableProductionConfig` in `infra/deployment-config.ts` |
| The review command, which the CI job `deployment:review` runs | `pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json` |
| The structure check | `deploy:validate` |

## How a sync keeps the index up to date

Each source has its own importer, the ImportSource step function, and it runs on a schedule. It copies the changed pages into the Corpus bucket (the S3 bucket that holds the documents) under the prefix of that source, and it writes a metadata file next to each page (a small JSON file that gives the search the page's title, date and identifiers).

When the import finishes, the IndexSource step function starts an ingestion job of the Bedrock Knowledge Base, the managed index that answers search, and the job indexes what the importer wrote. To see the full flow, including how a sync resumes and how it ends, read the [ingestion path, end to end](system/importing-and-indexing.md#the-ingestion-path-end-to-end).

The sync deletes a removed document and its metadata file from S3, but the vectors of that document (the numeric form of its text that the search uses) can remain until a successful indexing job. For an urgent removal, use [Withdrawn content](operations.md#withdrawn-content).

A failed import or index job sends an email. Each importer also has its own alarms.

The freshness alarm is a CloudWatch alarm that goes off when a source has had no complete sync within its freshness window.

When the indexing job succeeds but the import was incomplete, IndexSource sends no failure email, and the freshness alarm reports it instead.

| Item | Name |
|---|---|
| Corpus prefixes | `gitlab/`, `confluence/` |
| Metadata file suffix | `.metadata.json` |
| Schedule hours and poll interval | `SYNC_SCHEDULE_HOURS_UTC`, `SYNC_TIMING.pollInterval` in `infra/constructs/sync-timing.ts` |
| Import machine | `infra/constructs/import-machine.ts` |
| Index machine | `infra/constructs/index-machine.ts` |
| Freshness alarm | `IndexSourceSourceFreshnessAlarm<source>`, window `FRESHNESS_ALARM_WINDOW_HOURS` in `infra/constructs/sync-timing.ts` |

The sync of every source, GitLab and Confluence, runs at set hours of the day (UTC). To change the hours, we edit the schedule hours in code, and an architecture test then checks that a missed run and the freshness alarm stay within the stale-index threshold (the index age after which an answer says the index is stale; see the [decision record](adr/0027-a-stale-or-unreadable-index-still-answers-and-says-so.md)).

| Item | Name |
|---|---|
| Schedule hours | `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts` |
| The test | `tests/architecture/sync-cadence.architecture.test.ts` |

## GitLab

In order to answer from our GitLab repositories, we import the projects on the GitLab list and read them with a token.

### Add or remove repositories

To import a repository, we put its full path in the GitLab list and deploy. In production the list is `gitlabProjects` in `deployment/production.json`, and [Add a project or a space](deploy/deploy.md#add-a-project-or-a-space) gives the steps, including the token check.

- `gitlabProjects` holds full project paths (`group/subgroup/repo`): a JSON list in the production file, a comma-separated list on a dev command line. Empty means GitLab import is off. Setting it also stops the dev deploy from uploading the sample corpus, the small set of example documents that a dev deploy uploads while no GitLab project is configured.
- `gitlabBaseUrl` is the root address of the GitLab host. Do not add `/api/v4`, because the code adds it.
- We import only Markdown (`.md`) files, and each `.md` file becomes one citable document.
- A page can set its title, date and identifiers in its front matter, and they feed the metadata file. A page can also mark itself as deprecated there. The fields are `title`, `date` and `identifiers`, and a document is deprecated by `status: deprecated` or by `deprecated: true` (`yes` and `1` also count).

To remove a project, take it out of the list and deploy. While GitLab keeps at least 1 other project, the next sync marks the removed documents for removal, and a successful Knowledge Base ingestion job removes their vectors. Removing the last project of a source is not supported, because that deployment has no sync steps for the source and no sync marks its documents. For an urgent removal, follow [Withdrawn content](operations.md#withdrawn-content).

### The GitLab token

The GitLab token is the credential the importer uses to read the configured projects. The token must be a group or project access token of a service account (a bot user) with the Reporter role, not a person's token. For several projects, we use a group access token on a group that holds all of them.

The token needs the `read_api` scope and no other. The `read_repository` scope is not enough, because GitLab limits it to Git over HTTP and the repository files API, and the importer also calls `/projects/:id` and `/repository/tree` ([GitLab token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/)). A gitlab.com token expires after at most 365 days [VERIFY: GitLab documentation, not checked here], and the sync then fails with HTTP 401 until the token is replaced.

| Item | Name |
|---|---|
| Secret | `GitlabToken` |
| JSON shape | `{"token":"glpat-xxxx"}` |

### When GitLab content syncs

There is no webhook, so a push is picked up at the next scheduled run.

## Confluence

In order to answer from our Confluence spaces, we import the spaces on the Confluence list and read them with a token.

### Add or remove spaces

To import a space, we put its key in the Confluence list and deploy. In production the list is `confluenceSpaces` in `deployment/production.json`, and [Add a project or a space](deploy/deploy.md#add-a-project-or-a-space) gives the steps. For the token, see [Put a token into its secret](#put-a-token-into-its-secret).

- `confluenceSpaces` holds space keys, the short key in a space URL such as `ENG`, not the space names. Empty means Confluence import is off. It does not change whether the dev deploy uploads the sample corpus.
- To remove a space, take it out of the list and deploy. The next sync deletes its pages from S3. As for GitLab, removing the last space of the source is not supported.
- `confluenceBaseUrl` depends on the token type. The importer accepts both forms, and the wrong form for the token gives HTTP 401 on every sync.
  - Scoped API token, the default: `https://api.atlassian.com/ex/confluence/<cloudId>`. Read the cloud id with `curl -s https://<site>.atlassian.net/_edge/tenant_info`, which prints `{"cloudId":"<uuid>"}`.
  - Classic API token: `https://<site>.atlassian.net`.
- Pages export as the HTML that Confluence renders (`body-format=export_view`): macros are expanded and links are absolute. Page attachments are not exported.

### The Confluence token

The Confluence token is the credential the importer uses to read the configured spaces. The token belongs to a service account with read access to exactly the configured spaces. A scoped token needs the scopes `read:space:confluence` and `read:page:confluence`. We create the token at `id.atlassian.com/manage-profile/security/api-tokens`.

| Item | Name |
|---|---|
| Secret | `ConfluenceToken` |
| JSON shape | `{"email":"svc@you.co","token":"xxxx"}` |

## Put a token into its secret

We put tokens only into Secrets Manager. CDK creates one secret for each source with a random placeholder value during the deploy, and after the deploy we replace the value of each source we use. When Confluence gets its first space, the token goes into its secret before the deploy. The secret of an unused source can stay a placeholder. The procedure, which keeps the token out of shell history and the process list, is the step "Put the tokens into their secrets" in [3. Hand over](deploy/hand-over.md#put-the-tokens-into-their-secrets). To rotate a token, run the same commands again. No deploy is needed.

## Settings and access

A deploy also reads settings that are not tokens, such as the answer model, the Daily question cap and the access mode, which sets whether the API requires a shared secret. To see every setting with its range and default, including the Backstage settings, read the [configuration reference](deploy/configuration-reference.md). In the default access mode, `none`, anyone with the API URL can read the indexed corpus through the answers. The corpus holds only content every employee can read. To see the other mode, `secret-header`, read the [decision record on API protection](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md).
