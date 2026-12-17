# Owner checklist

On this page we list the open decisions and actions that only the Owner, who decides for HIBA, can take. In order to close a row, fill its "Decided on" and "Decision" columns, record the settled row in the [decision log](decision-log.md), and then delete the row. Do not renumber the other rows, because other pages cite row numbers.

While preparing the deploy, the Deployer, who configures and deploys HIBA, asks the Owner some of the same questions in [Ask the Owner the questions](deploy/prepare.md#ask-the-owner-the-questions): rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1. We record the Owner's decision on each of them on this page.

## Access and security

The Owner decides who can call HIBA and who holds its secrets.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection for the company account: keep the default, where anyone with the URL can call the API, or require a shared secret | With the default, anyone with the URL can read the corpus. With the shared secret, only callers that hold it can call the API, and the Backstage backend plugin is the intended holder. The [API protection ADR](adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) describes both modes | | |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens, and where the expiry dates are tracked | A gitlab.com token expires, and the sync then fails until someone rotates the token. You will find the limit under [The GitLab token](sources-and-tokens.md#the-gitlab-token) | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text, so logging them stores document text and questions | | |
| 2.4 | Who receives the Backstage shared secret | Needed only when the API requires the shared secret. The plugin README explains how the secret reaches Backstage | | |
| 2.5 | Service accounts for GitLab and Confluence, and a company AWS account for the system, in place of the Owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts | | |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the corpus bucket, and can unmask masked log data | Only this role reads that data, as [personal data and retention](system/data-flow-inventory.md) describes. The Deployer creates the role during the deploy, and the Owner names the people who can assume it | | |

| What | Exact name |
|---|---|
| API protection modes | `none` and `secret-header` |
| Backstage setting for the shared secret | `rag.sharedSecret` |
| IAM action that unmasks log data | `logs:Unmask` |

## Privacy and data

The Owner decides where model calls are allowed to run in the company account.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | In the company account, model calls route within the EU geography (6 Regions through the `eu.` profile), not only in eu-west-1 | The dev account already routes model calls this way. The company account needs the same decision in writing | | |

## Cost

The Owner sets the spending limits and decides on the AWS resources that cost money.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | The daily question cap and the monthly budget for the company account | The monthly budget must be at least the minimum that the [cost](system/cost.md#daily-question-cap-spend-stop-and-monthly-budget) page gives. Below that minimum, normal use reaches 100 % of the budget, AWS Budgets starts the Budget watcher, and the Budget watcher sets the Spend stop, which refuses every question until a person clears it. The production values go in the deployment file, as [Fill the deployment file](deploy/prepare.md#fill-the-deployment-file) describes | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Without the active tag the budgets see no spend. To see which account activates it and how long it takes, read [Activate the cost tag](deploy/hand-over.md#activate-the-cost-tag) | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks have an unmeasured monthly cost, and the monthly budget stops answering at its limit | | |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account | 3 CloudWatch log groups written by the Lambda functions that CloudFormation runs while it deploys `RagIngestionStack` remain after the stack was deleted. They have no retention period, so their logs are never deleted, and they hold about 10 KB in total [VERIFY: read in the dev account]. The Owner runs the delete commands | | |

| What | Exact name |
|---|---|
| Settings behind row 4.1 | `dailyCap` and `monthlyBudgetUsd` |
| Prefix of the log groups in row 4.4 | `/aws/lambda/RagIngestionStack-Custom` |

## Operations

The Owner decides who receives alerts and who acts on them.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named Owner for the alarms | Dev alerts go to the Owner's personal email. The [runbook](RUNBOOK.md) says what to do, not who does it | | |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusals alarm | Without a reader, nobody sees when answers get worse. When a user gives a thumbs-down, an EventBridge Pipe sends one email through the ops topic, the SNS topic that emails the alert address | | |
| 5.3 | Baseline retrieval quality on a small real corpus before opening HIBA to all teams | The vector index has no real documents until a real sync completes | | |
| 5.4 | Put a real GitLab token in the dev GitLab token secret before dev syncs a real GitLab | In the dev account the sync reads a mock GitLab source and uses its own secret, so the dev GitLab token secret holds a placeholder. If dev syncs a real GitLab with the placeholder, each sync fails with HTTP 401 and the failure and freshness alarms send emails to the ops topic | | |
| 5.5 | Review the Non-answer check 1 month after go-live | We keep the Non-answer check. After 1 month of real use, the Owner reads the counts of its calls and refusals and decides whether to reopen the decision to keep it. To see how the counts are made, read [the review of the Non-answer check](#the-review-of-the-non-answer-check) | | |

| What | Exact name |
|---|---|
| Dev token secret in row 5.4 | `GitlabToken` |
| Setting that turns the schedules on | context `syncSchedulesEnabled` |

## Sync at company scale

In order to let the Owner set the sync pacing, the Deployer gathers these facts.

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 6.1 | Corpus numbers from the Deployer: Markdown files per project, pages per space, the largest space, the GitLab plan, and whether GitLab is gitlab.com or self-managed | They set the batch size and the pacing | | |

## Checks on a deployed system

Tests cover these facts, but each one needs a deployed system to check it. For each one, record the date, the command and its output.

| # | Check | How to check | Checked on | Result |
|---|---|---|---|---|
| 7.1 | When the API requires the shared secret, a signed session id (the id of one conversation) that belongs to another user does not continue that conversation. It starts a new session | Send user A's `sessionId` with user B's `x-rag-user`. Expect status 200 and an audit record with `sessionOwnerMismatch: true` | | Not run: dev runs without the shared secret. Unit tests cover it |
| 7.2 | A sync reads the list of allowed projects and spaces that is packaged with the importer | Start one sync with a real token. The sync reads the list of allowed GitLab projects, and the list of allowed Confluence spaces when Confluence is on. Expect the importer Lambda log to show the projects, and the spaces when Confluence is on, that these lists name | | The package and the environment were checked. No sync with a real token has run |

| What | Exact name |
|---|---|
| List of allowed GitLab projects | `allowed-projects.json` |
| List of allowed Confluence spaces | `allowed-spaces.json` |

## The review of the Non-answer check

In order to decide whether to keep the Non-answer check, we review it 1 month after go-live. The Non-answer check is the model call that reads an answer after the grounding check, and it refuses the answer when the answer only says that the documents hold no answer. Without it, such a reply would pass as a sourced answer, and the decision is to keep the check. After 1 month of real use we count how often it runs and refuses. The Owner or the Deployer counts its calls and its refusals and reports the 2 numbers with the time range, and the Owner then judges them and decides whether to reopen the decision.

The audit log keeps records for 1 month, so the count must run no later than 1 month after go-live. To run the count, follow the procedure and its query in the [operations procedures](operations.md#review-the-non-answer-check). To see why we keep the check, read decision D-298 in the [decision log](decision-log.md#d-298).
