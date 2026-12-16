# Checks before access opens, and rollback

This page is for the Owner before access opens, and for the person with AWS admin rights after a failed first deploy.
It holds the checks before Users get access, the risks we manage, and the stop and rollback rules. The deploy steps are in the [deployer guide](deployer-guide.md), section 4.

A successful CloudFormation deploy is not a decision to release.

## Checks before access opens

Before Users get access, we prove each point of this list and keep the proof: the date, the person, the command output and any failed step.
We keep access closed if we cannot show proof for any point. The checks promise no response time and no out-of-hours cover.
The [deployer guide](deployer-guide.md), section 5, holds the checks for the first deploy, and the [release checks](release-checks.md) hold the commands for the IAM, API, feedback, metadata and CI points.
The [runbook](RUNBOOK.md) holds the procedures that the points below use.

- A browser origin that is not trusted causes no Question work and no feedback write.
- A logged-out Backstage session is denied. A logged-in session reaches the Backstage backend.
- Backstage reaches the API. In mode `none`, which is the default, direct access also works. In mode `secret-header`, a direct call gets 403.
- A grounded answer has usable citations. A question that the documents cannot support gets a
  refusal. Feedback is recorded.
- A stale, missing or unreadable last complete sync does not block:
  answers still return, marked as stale. A failed status read reports an unknown index age.
- A source sync handles a partial failure or an overlap safely.
- Alert delivery works. We replace `opsAlertEmail` in `deployment/production.json`, deploy through the reviewed GitLab path and confirm that the SNS subscription is not `PendingConfirmation`.
  Then we trigger 1 harmless test alarm and check that it arrives through the configured channel.
- Audit and log retention are set. Every target CloudWatch audit and operations log group has `RetentionInDays=30`.
- Feedback expires. `FeedbackTable` has TTL (time to live: automatic expiry of old items) enabled on the `ttl` attribute.
  DynamoDB deletes expired items later, not at an exact time, so we check that a short-lived test record becomes eligible for deletion. We do not claim that deletion happens at exactly 30 days.
- Cost tag attribution works. The `user:project$rag-system` filter appears on both deployed budgets (monthly and daily),
  and Billing or Cost Explorer data shows that the spend of the target account is attributed to that tag.
  The Spend stop does not work through the budget until the tag is active, so the [runbook](RUNBOOK.md#spend-stop-blocks-all-query-spend) says to engage it by hand until this point passes.
- A manual restore and re-index drill has run. We set the Spend stop, then run the recovery exercise on a disposable test source that
  is configured for import (a canary). First we save a snapshot of the sync state and the documents. Then we test
  the restore and the re-index, verify S3, clear the Spend stop and ask a verification question in a new conversation. `RETAIN` is not a backup or a restore procedure.
- The Budget watcher and the Spend stop work. The Spend stop does not cancel work that the system has already accepted, retract delivered answers, or stop ingestion.

The production configuration rejects the checked-in recipient `replace-me@example.invalid` before review or deploy.
The Backstage host route, the sidebar, the Backstage backend and the authentication settings have their own guide.

Where it lives:

| What | Where |
|---|---|
| Stale marker | `index.stale: true` |
| Modes `none` and `secret-header` | ADR-0019, ADR-0020; [what that means](system/system-map.md#read-this-first-access-and-status) |
| Backstage plugin guide | `frontend/packages/backstage-plugin-rag/README.md` (in the repository, not on this site) |

## Risks to manage

| Severity | Finding | Required response |
|---|---|---|
| High | A successful CDK deployment proves that the infrastructure exists. It does not prove source correctness, shared-secret authentication, freshness or answer quality. | Run the checks above before access opens. |
| High | In mode `none` the API has no authentication and no IP allowlist. The plugin checks sign-in, not per-page access. | Index only projects and spaces that every employee can read. |
| High | The cost-allocation tag and budget take time to start and can be inactive at first. | Activate and verify the tag in Cost Explorer; retain the Daily question cap and the Spend stop as independent controls. |
| Medium | Real source onboarding can introduce stale, withdrawn, or mis-scoped content. | Start with a small text corpus and exercise pause, deletion, and re-index workflows before broadening scope. |
| Medium | The Backstage plugin passes its package tests but has not run in the company Backstage. | Install the exact tarball, test logged-out denial and the authenticated Backstage backend, and record the actual egress before access opens. |
| Deferred | We do not support attachments and per-document ACLs. | We do not index content that needs them. |

## What `env=prod` protects

The production job deploys with `--context env=prod`. It turns on 2 protections:

- Termination protection on the stacks, so an accidental `cdk destroy` fails.
- `RETAIN` on every data store: the corpus bucket, SystemStateTable, the S3 Vectors bucket and
  index, the Knowledge Base, and the feedback and conversation tables. A stack replacement then keeps your data.

## Stop conditions and rollback

Stop and investigate if any of these differ from the reviewed values. Do not continue. The values are the account
and Region, the list of stacks, the model ARN, the origin, the source scope and the diff.

To contain answering, use the Spend stop. Pause ingestion when you doubt the
integrity of the corpus. Before you delete anything, roll back as the runbook, "Rollback", describes.

Do not destroy production resources to recreate them. `RETAIN` is not a backup. Test a re-index or a
manual restore before you depend on it.

## After a failed first production deploy (for the Deployer)

CloudFormation rolls back the failed
stack to `ROLLBACK_COMPLETE`. Production stacks keep some resources after a rollback (`RemovalPolicy.RETAIN` in `infra/`):

| Stack | Resources kept in production |
|---|---|
| `RagIngestionStack` | `CorpusBucket`, `FreshnessTable` (SystemStateTable, ADR-0024), the S3 Vectors `VectorBucket` and `VectorIndex`, the Knowledge Base role, the Knowledge Base `rag-s3v-kb` and its data sources, `GitlabToken`, `ConfluenceToken` |
| `RagRetrievalStack` | `FeedbackTable`, `ConversationTable` (it holds question text), the log group `/rag/audit-retrieval` |

The names `rag-s3v-kb` and `/rag/audit-retrieval` are fixed, and so are the names of the data sources (`rag-s3v-kb-s3-<prefix>-sem`). A second deploy
fails while they exist. All other names are generated, so a second deploy creates new ones beside the old ones.

Before deletion, identify each retained resource and verify its contents. Stop and obtain the Owner's decision
if it contains data or its contents are unknown. Confirm the backup and recovery plan before deleting any retained resource.
To deploy again:

1. Turn off termination protection on the failed stack, then delete it:
   `aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name <failed stack> --region eu-west-1`,
   then `aws cloudformation delete-stack --stack-name <failed stack> --region eu-west-1`.
2. Delete the kept resources with a fixed name only after the checks and Owner's authorization above.
3. The deployer restarts at the [deployer guide](deployer-guide.md), section 4, step 2.

## Teardown

Do not tear down production to recreate it. To delete it on purpose, first turn off termination
protection. Then empty the S3 Vectors index (it deletes only when empty) and the `RETAIN`
buckets by hand. A dev account has neither protection: delete the S3 Vectors index first, then
`pnpm exec cdk destroy RagRetrievalStack RagIngestionStack` removes it. The [runbook](RUNBOOK.md#teardown-dev), "Teardown (dev)", has the commands.

All pages: [docs home](index.md).
