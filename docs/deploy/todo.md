# To do in the production account

Nothing has run in the production account yet. No production deploy has run, and the GitLab CI pipeline has not run, because GitHub holds the repository and does not run it. This page lists everything that we have only done in dev, or not done at all, and that the Owner does in the production account. The phase pages give the steps. This list adds what to record, so that we can update [Status and risks](../system/status-and-risks.md) afterwards.

For each item, record the date, the command and its output, and report them with the [report to the Owner](hand-over.md#go-live-checklist).

## Before the deploy

In order to fill the deployment file, the Owner settles these decisions. Each one is a row on [Status and risks](../system/status-and-risks.md#owner-decisions-and-actions).

- Get service accounts for GitLab and Confluence, and a production AWS account for HIBA, in place of the Owner's personal tokens and dev account (row 2.5).
- Name who rotates the GitLab and Confluence tokens and where their expiry dates are tracked (row 2.2).
- Set the daily question cap and the monthly budget (row 4.1), and name who activates the `project` cost tag (row 4.2).
- Choose the production chat model. Only Claude Haiku 4.5 has been used, so run the [Evaluation](company-evaluation-set.md) with any other model before you choose it.
- Give the alert address, a team address or channel and not a person, and name the Owner for the alarms (rows 5.1 and 5.2).
- Name the role that starts a sync, sets the Spend stop, deletes objects and disables a schedule, and who responds to alarms at night (row 5.6).
- Collect the corpus numbers: Markdown files per project, pages per space, the largest space, and the GitLab plan (row 6.1).

## Changes to make before go-live

These changes need code or setup that this guide does not cover yet, so the Owner raises a ticket for each one, and a Developer builds it.

- Give HIBA the subdomain `ask-hiba.dunqa.io`. It serves both the query API and the docs site, each at a different endpoint. The ticket settles the 2 endpoints and who creates the DNS record and the certificate.
- Rename the repository from `rag-system` to a name that matches HIBA, and update the clone address, the GitLab project and every page that names the old name.
- Review how Backstage authenticates to the API. The API runs in mode `none` today, with no authentication, as [ADR-0020](../adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) describes.
- Review how HIBA identifies each User. Today the Backstage plugin checks only that a person is signed in to Backstage, and sends a hash of that person's Backstage identity in the `x-rag-user` header. In mode `none` anyone can send any value in that header, so the API cannot trust it.
- Add a VPC configuration, so that the API and the calls to Bedrock use a private network path (SEC-13).

## While you prepare and deploy

In order to replace the dev figures and estimates with production ones, record these values during [1. Prepare](prepare.md) and [2. Deploy](deploy.md).

- Time the Claude Marketplace subscription after the first model call. We assume up to 15 minutes.
- Record the 3 values that the Titan Text Embeddings V2 agreement command prints. Dev prints `AUTHORIZED AVAILABLE AVAILABLE`.
- Read the Lambda concurrency limit on the Service Quotas page, and run the [account concurrency probe](../probe-recipes.md#r14-account-concurrency). Dev reads 400.
- Read the Bedrock quotas of the chosen model in Service Quotas. The [question path limits](../system/question-path-reference.md#limits-on-the-question-path) give the dev figures.
- Read the account's model invocation logging configuration with `aws bedrock get-model-invocation-logging-configuration`. Dev returns an empty configuration.
- On the first pipeline run, read every `WARN` line of the review log, and check that the template hash in CI matches the local hash, that the pinned AWS CLI zip passes `sha256sum -c` on the runner, and that the deploy job acts on the reviewed `cdk.out` folder. The [GitLab CI pipeline](../ci-pipeline.md) page describes each check.
- Time the first production deploy. We estimate 15 to 30 minutes.

## After the deploy, before access opens

In order to open HIBA to Users, run these tests, which have run only on the source mock in dev or not at all.

- Run the first real GitLab sync and time it. Check that the importer log lists the projects in `allowed-projects.json`, and the spaces in `allowed-spaces.json` when Confluence is on.
- Run the first real Confluence sync, and open the citation of a page with a long title to check that the short address opens the right page.
- Test retrieval after a page is updated and after a page is deleted in a real source.
- Run a drill of [urgent removal](../operations.md#urgent-removal) for each source.
- Run the Knowledge Base lifecycle again in the production account.
- Review what the service accounts can read (SEC-3).
- Ask the Backstage owner to install the 2 plugins in the company Backstage, then send a signed-in and a signed-out request through it.
- Build the [company evaluation set](company-evaluation-set.md) after the first sync, and have the Owner approve the cases and set the pass marks.
- Run the Owner's spot check of about 30 real questions, and record a baseline of retrieval quality on a small real corpus (row 5.3).
- Ask a question, then a follow-up with the first answer's session id in the `x-rag-session-id` header. The test passes when the second answer is in context and has at least 1 citation.
- Run a Spend stop drill as [Spend stop](../operations.md#spend-stop) describes.
- Run the [release checks](../release-checks.md#before-access-opens).

## After the first month

In order to replace the cost and alarm estimates, read these after real use.

- Check in Cost Explorer that tagged model spend appears, then compare the first bill with the [cost](../system/cost.md) estimates and confirm the monthly budget.
- Check that a real budget notification reaches the Budget watcher, the Lambda that sets the Spend stop.
- Compare the embedding cost of the first full ingestion with the estimate of about 10 USD.
- Run [Review the Non-answer check](../operations.md#review-the-non-answer-check) before the 30-day audit log expires (row 5.5).
- Read the p95 of the query Lambda `Duration`, which the stage rate assumes is about 6 s.
- Check the alarm thresholds against real traffic, starting with `ObservabilityBedrockThrottlesAlarm`.
- Check whether the stale-index warning appears when a sync has not completed for longer than the warning age.
