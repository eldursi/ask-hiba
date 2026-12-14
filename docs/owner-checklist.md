# Owner checklist

This page lists the open decisions and actions that only the Owner can take. In order to close a row, fill the
**Decided on** and **Decision** columns. Then record the settled row in `docs/decision-log.md`, delete the row and
renumber the rows after it.

## Find your work

- **Decisions:** choose the source, access, privacy, cost and operating owners in sections 1 to 6.
- **Operating actions:** activate the cost tag, arrange service accounts and resolve the dev token in sections 2, 4 and 5.
- **Evidence checks:** record the live results in [section 7](#7-live-checks-still-open).

## 1. Governance of the corpus

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 1.1 | Who decides which employee-readable projects and spaces are configured for import | The configuration is the only record (project paths, Confluence spaces) | 2026-12-03 | No separate approval. The Owner names them; the Deployer configures them (D-269) |

## 2. Access and security

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 2.1 | API protection mode for the company account: keep the default `none` or set `secret-header` | `none` is the owner-accepted default (ADR-0019): anyone with the URL can read the corpus. `secret-header` (ADR-0020): only callers that hold the shared secret can call the API. The Backstage backend plugin is the intended holder. `DEPLOYER.md` owner question 1 asks this | | |
| 2.2 | Token custody: who rotates the GitLab and Confluence tokens and where expiry dates are tracked | gitlab.com tokens expire after at most 365 days; the sync then fails with 401 until rotated | | |
| 2.3 | Keep Bedrock model invocation logging off | Prompts carry document text; logging them is a privacy decision, not a default | | |
| 2.4 | Who receives the Backstage shared secret (`rag.sharedSecret`) | Needed only in `secret-header` mode; the plugin README says how it reaches Backstage | | |
| 2.5 | Turn on account-level detection in the company account: a CloudTrail trail (a record of every AWS API call), GuardDuty (threat detection), Security Hub (a security score) and IAM Access Analyzer (finds resources shared outside the account) | The dev account has none of the 4 (best-practices check, SEC04). They cover the whole account, so the company's cloud team may already run them | | |
| 2.6 | Service accounts for GitLab and Confluence, and a company AWS account for the system, in place of the owner's personal tokens and dev account | The owner leaves at the end of 2026; tokens made on a personal account stop working when it is closed; the platform team can create the service accounts | | |

## 3. Privacy and data

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 3.1 | Model calls route within the EU geography (6 Regions through the `eu.` profile), not only eu-west-1, in the company account | Accepted for the dev account; the company account needs the same acceptance in writing | | |

## 4. Cost

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 4.1 | `dailyCap` and `monthlyBudgetUsd` for the company account | The budget must be at least `dailyCap` x 30 x 0.07 USD, or the monthly stop triggers in normal use. Current values: `DEPLOYER.md`, "The file, filled" | | |
| 4.2 | Who activates the `project` cost-allocation tag in the company account | Only the Organizations management account can; 24 to 48 hours of lead time after the first deploy | | |
| 4.3 | Does the dev account stay deployed after the handover? | The dev stacks cost a little every month; the monthly budget stops answering at its limit | | |
| 4.4 | Delete the log groups that deleted dev stacks leave in the dev account (`RagStack`, `RagDocsStack`, `RagWebStack`, old custom-resource Lambdas) | They have no retention, so they never expire; about 200 KB in total. The owner runs the delete commands | | |

## 5. Operations

| # | Decision or action | Why it matters | Decided on | Decision |
|---|---|---|---|---|
| 5.1 | Alert address for the company account (a team address or channel, not a person) and a named Owner for the 32 alarms | Dev alerts go to the owner's personal email; the runbook says what to do, not who | | |
| 5.2 | Who reads the feedback (thumbs-down reports) and the refusal-rate alarm | Without a reader, nobody sees when answers get worse. A new thumbs-down sends 1 email to the alarm inbox | | |
| 5.3 | Baseline retrieval quality on a small real corpus before opening to all teams | The vector index has no real documents until a real sync completes | | |
| 5.4 | Put a real GitLab token in the dev `GitlabToken` secret before dev syncs a real GitLab | Dev syncs the source mock with its own secret, and the schedules stay off until context `syncSchedulesEnabled` is `true`. With a real GitLab and the placeholder, each sync fails with HTTP 401 and emails the failure and freshness alarms | | |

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

Related pages: `DEPLOYER.md` (its questions overlap rows 2.1, 2.2, 2.4, 4.1, 4.2 and 5.1),
`docs/system/data-flow-inventory.md` (personal data).
