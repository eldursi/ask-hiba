# Owner checklist

This page lists the open decisions and actions that only the Owner can take. In order to close a row, fill its "Decided on" and "Decision" columns, record the settled row in the [decision log](decision-log.md), and then delete the row. Do not renumber the other rows, because other pages cite row numbers.

## Find your work

This section says which part of the page holds which kind of work.

- Decisions: access, privacy, cost, operations and sync settings, in the first 5 sections below.
- Operating actions: activate the cost tag, arrange service accounts and resolve the dev token, in the access, cost and operations sections.
- Evidence checks: record the live results in [live checks still open](#live-checks-still-open).
- After go-live: review the Non-answer check, row 5.5.

The Deployer asks the Owner some of the same questions in [Ask the Owner the questions](deploy/prepare.md#ask-the-owner-the-questions) (rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1). The Owner's decision on each of them is recorded on this page.

## Access and security

This section holds the decisions on who can call HIBA and who holds its secrets.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection for the company account: keep the default, where anyone with the URL can call the API, or require a shared secret | With the default, anyone with the URL can read the corpus. With the shared secret, only callers that hold it can call the API, and the Backstage backend plugin is the intended holder. The [API protection ADR](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) describes both modes | | |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens, and where the expiry dates are tracked | A gitlab.com token expires, and the sync then fails until someone rotates the token. [The GitLab token](sources-and-tokens.md#the-gitlab-token) gives the limit | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text, so logging them stores document text and questions | | |
| 2.4 | Who receives the Backstage shared secret | Needed only when the API requires the shared secret. The plugin README says how it reaches Backstage | | |
| 2.5 | Service accounts for GitLab and Confluence, and a company AWS account for the system, in place of the owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts | | |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the corpus bucket, and can unmask masked log data | Only this role reads that data, as [personal data and retention](system/data-flow-inventory.md) describes. The Deployer creates the role during the deploy, and the Owner names the people who can assume it | | |

The settings behind these rows are the API protection modes `none` and `secret-header`, the Backstage setting `rag.sharedSecret` and the IAM action `logs:Unmask`.

## Privacy and data

This section holds the decision on where model calls may run.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | In the company account, model calls route within the EU geography (6 Regions through the `eu.` profile), not only in eu-west-1 | The owner accepted this for the dev account. The company account needs the same acceptance in writing | | |

## Cost

This section holds the decisions on the spending limits and on the AWS resources that cost money.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | The daily question cap and the monthly budget for the company account | A monthly budget below the rule on the [cost](system/cost.md#the-3-cost-limits) page sets the Spend stop in normal use. [Fill the deployment file](deploy/prepare.md#fill-the-deployment-file) holds the production values | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Without the active tag the budgets see no spend. [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) says which account activates it and how long it takes | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks have an unmeasured monthly cost, and the monthly budget stops answering at its limit | | |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account | 3 log groups of the custom-resource Lambdas of `RagIngestionStack` remain after the stack was deleted. They have no retention, so they never expire, and they hold about 10 KB in total [VERIFY: read in the dev account]. The owner runs the delete commands | | |

The settings behind row 4.1 are `dailyCap` and `monthlyBudgetUsd`. The log groups in row 4.4 start with `/aws/lambda/RagIngestionStack-Custom`.

## Operations

This section holds the decisions on who receives alerts and who acts on them.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named Owner for the alarms | Dev alerts go to the owner's personal email. The [runbook](RUNBOOK.md) says what to do, not who does it | | |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusals alarm | Without a reader, nobody sees when answers get worse. A new thumbs-down sends 1 email to the alarm inbox | | |
| 5.3 | Baseline retrieval quality on a small real corpus before opening HIBA to all teams | The vector index has no real documents until a real sync completes | | |
| 5.4 | Put a real GitLab token in the dev GitLab token secret before dev syncs a real GitLab | Dev syncs the source mock with its own secret, and the schedules stay off until they are turned on. With a real GitLab and the placeholder token, each sync fails with HTTP 401 and emails the failure and freshness alarms | | |
| 5.5 | Review the Non-answer check 1 month after go-live | The owner kept the check and decides after 1 month of real use whether to reopen the decision. See [the review of the Non-answer check](#the-review-of-the-non-answer-check) below | | |

The dev token secret in row 5.4 is `GitlabToken`, and the setting that turns the schedules on is the context `syncSchedulesEnabled`.

## Sync at company scale

This section holds the facts the Deployer gathers so that the Owner can set the sync pacing.

| # | Decision or action | Recommendation | Decided on | Decision |
|---|---|---|---|---|
| 6.1 | Corpus numbers from the Deployer: Markdown files per project, pages per space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed | They set the batch size and the pacing | | |

## Live checks still open

This section lists the facts that tests cover but that need a live deploy to prove. Record the date, the command and its output for each one.

| # | Check | What proves it | Checked on | Result |
|---|---|---|---|---|
| 7.1 | With the shared secret on, another user's signed session id starts a new session | Send user A's `sessionId` with user B's `x-rag-user`. Expect status 200 and an audit record with `sessionOwnerMismatch: true` | | Not run: dev runs without the shared secret. Unit tests cover it |
| 7.2 | A sync reads the bundled allowlist | Start 1 sync with a real token. Expect the importer log to show the scopes from `allowed-projects.json`, and from `allowed-spaces.json` when Confluence is on | | The package and the environment were checked. No sync with a real token has run |

## The review of the Non-answer check

This section explains row 5.5. The Non-answer check is the model call that reads an answer after the grounding check, and it refuses the answer when the answer only says that the documents hold no answer. The owner kept the check and wants to see how often it runs and refuses after 1 month of real use, and then decides whether to reopen the decision. The Owner or the Deployer counts its calls and its refusals and reports the 2 numbers with the time range, and the owner judges them.

The audit log keeps records for 1 month, so the count must run no later than 1 month after go-live. The procedure and its query are in the [operations procedures](operations.md#review-the-non-answer-check). The reason for the check is in the [decision log](decision-log.md#d-298).

## Related pages

- [Decision log](decision-log.md): the current decisions and why each was made.
- [Status and risks](system/status-and-risks.md): what is proven live and which risks are open.
- [Requirements](system/requirements.md): the entry page of Decide.

All pages: [docs home](index.md).
