# Owner checklist

This page lists the open decisions and actions that only the Owner can take. In order to close a row, fill the
**Decided on** and **Decision** columns. Then record the settled row in the [decision log](decision-log.md) and delete the row.
Do not renumber the other rows, because other pages cite row numbers.

## Find your work

- Decisions: choose access, privacy, cost, operations and sync settings in sections 2 to 6.
- Operating actions: activate the cost tag, arrange service accounts and resolve the dev token in sections 2, 4 and 5.
- Evidence checks: record the live results in [section 7](#7-live-checks-still-open).
- After go-live: review the Non-answer check in [section 8](#8-after-go-live-review-the-non-answer-check).

## 1. Governance of the corpus

No open rows.

## 2. Access and security

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection mode for the company account: keep the default `none` or set `secret-header` | `none` is the owner-accepted default (ADR-0019): anyone with the URL can read the corpus. `secret-header` (ADR-0020): only callers that hold the shared secret can call the API. The Backstage backend plugin is the intended holder. the [deployer guide](deployer-guide.md) asks this as owner question 1 | | |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens and where expiry dates are tracked | gitlab.com tokens expire after at most 365 days; the sync then fails with 401 until rotated | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text; logging them stores document text and questions for 1 month | | |
| 2.4 | Who receives the Backstage shared secret (`rag.sharedSecret`) | Needed only in `secret-header` mode; the plugin README says how it reaches Backstage | | |
| 2.5 | Service accounts for GitLab and Confluence, and a company AWS account for the system, in place of the owner's personal tokens and dev account | Tokens that belong to a person's account stop working when that account closes. The platform team can create the service accounts | | |
| 2.6 | The Owner's AWS role, which reads the audit logs, the feedback table and the corpus bucket, and holds `logs:Unmask` | Only this role reads that data ([personal data and retention](system/data-flow-inventory.md)). The Deployer creates it in step 11 of the [deployer guide](deployer-guide.md), and the Owner names the people who can assume it | | |

## 3. Privacy and data

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | Model calls route within the EU geography (6 Regions through the `eu.` profile), not only eu-west-1, in the company account | Accepted for the dev account; the company account needs the same acceptance in writing | | |

## 4. Cost

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | `dailyCap` and `monthlyBudgetUsd` for the company account | The budget must be at least `dailyCap` x 30 x 0.07 USD, or the monthly stop triggers in normal use. Current values: the [deployer guide](deployer-guide.md), "The file, filled" | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Only the Organizations management account, or a standalone account, can. The tag key can take up to 24 hours to appear after the first deploy | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks have an unmeasured monthly cost; the monthly budget stops answering at its limit | | |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account (`RagStack`, `RagDocsStack`, `RagWebStack`, old custom-resource Lambdas) | They have no retention, so they never expire; about 200 KB in total. The owner runs the delete commands | | |

## 5. Operations

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named Owner for the 32 alarms | Dev alerts go to the owner's personal email; the runbook says what to do, not who | | |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusal-rate alarm | Without a reader, nobody sees when answers get worse. A new thumbs-down sends 1 email to the alarm inbox | | |
| 5.3 | Baseline retrieval quality on a small real corpus before opening to all teams | The vector index has no real documents until a real sync completes | | |
| 5.4 | Put a real GitLab token in the dev `GitlabToken` secret before dev syncs a real GitLab | Dev syncs the source mock with its own secret, and the schedules stay off until context `syncSchedulesEnabled` is `true`. With a real GitLab and the placeholder, each sync fails with HTTP 401 and emails the failure and freshness alarms | | |
| 5.5 | Review the Non-answer check 1 month after go-live | The owner kept the check and decides after 1 month of real use whether to reopen the decision. The procedure is in [section 8](#8-after-go-live-review-the-non-answer-check) | | |
| 5.6 | Approve removing the `bedrock:InvokeModelWithResponseStream` grant of the query role | Nothing streams, so the grant is unused. The Developer makes the change in `infra/constructs/query-api-construct.ts` and tests it in dev | | |

## 6. Sync at company scale

| # | Decision or action | Recommendation | Decided on | Decision |
|---|---|---|---|---|
| 6.1 | Corpus numbers from the deployer: Markdown files per project, pages per space, the largest space, the GitLab plan, gitlab.com or self-managed | They set the batch size and the pacing | | |
| 6.2 | Optional: fixed machine names, so each role's trust policy can require `aws:SourceArn` | Not now; revisit if the account gains more admins | | |

## 7. Live checks still open

The code is tested, but these facts need a live deploy. Record the date, the command and its output for each one.

| # | Check | What proves it | Checked on | Result |
|---|---|---|---|---|
| 7.1 | Mode `secret-header` only: another user's signed session id starts a new session | Send user A's `sessionId` with user B's `x-rag-user`. Worked when: status 200 and `sessionOwnerMismatch: true` in the audit record | | Not run: dev runs mode `none`. Covered by unit tests |
| 7.2 | A sync reads the bundled allowlist | Start 1 sync with a real token. Worked when: the importer log shows the scopes from `allowed-projects.json` (and `allowed-spaces.json` when Confluence is on) | | The package and the environment were checked; no sync with a real token has run |

## 8. After go-live: review the Non-answer check

The Non-answer check is the model call that reads an answer after the grounding check and refuses it when the answer
only says that the documents hold no answer. The owner kept it and wants to see its use after 1 month of real use,
then decides whether to reopen the decision. The Owner or the Deployer counts its calls and its refusals and reports the numbers.
The owner judges them.

1. Take the go-live date, the day Users got access. Do the count 1 month after it. The log group
   `/rag/audit-retrieval` keeps records for 1 month, so do not wait longer than that.
2. Run this query in CloudWatch Logs Insights on the log group `/rag/audit-retrieval` (eu-west-1), with the time range
   from the go-live date to now.

   ```
   filter outcome = 'answered' or (outcome = 'refused' and @message like /"type":"non-answer-check"/)
   | fields strcontains(@message, '"type":"non-answer-check"') as refusedByCheck
   | stats count(*) as checkCalls, sum(refusedByCheck) as checkRefusals
   ```

3. Report the 2 numbers, `checkCalls` and `checkRefusals`, and the time range. The query returns 1 row with both numbers.

The check runs on every answered record and on every record it refused, so those 2 together are its calls.
A record it refused has a step of `"type":"non-answer-check"` in the field `steps`. An answered record whose
check failed carries the step type `non-answer-check/backend-unavailable` and still counts as a call; the
pattern above does not count it as a refusal. The result holds counts only, no question text.
A time range that starts before the first record, or a go-live date that is not the first day of traffic, changes
the counts, so report the range you used.

[VERIFY] The query has not run against a deployed log group. If it returns an error or a row of 0, report the
exact output and stop.

The saved query "RAG unanswered questions (run for 7 days)" uses the same match on `"type":"non-answer-check"`
(see "Weekly report" in the [runbook](RUNBOOK.md#weekly-report-questions-the-corpus-cannot-answer)). The decision is D-298 in the [decision log](decision-log.md).

Related pages: the [deployer guide](deployer-guide.md) (its questions overlap rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1)
and [personal data and retention](system/data-flow-inventory.md).

All pages: [docs home](index.md).
