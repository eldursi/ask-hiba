# Checks before access opens, and rollback

> **Company account deploy steps: `DEPLOYER.md` (repo root), section 4.** This page holds what comes
> around those steps: the checks before access opens, the risks to manage, and the stop and
> rollback rules for the Owner.

A successful CloudFormation deploy is not a decision to release.
The sections below describe what we check before Users get access, which risks we manage, and how we stop and roll back.

## Checks before access opens

Before Users get access, we prove each of these points and keep the proof: the date, the person and the command output.
The [release checks](release-checks.md) hold the commands that prove the IAM, API, feedback, metadata and CI points.

- A browser origin that is not trusted causes no Question work and no feedback write.
- A logged-out Backstage session is denied. A logged-in session reaches the Backstage backend.
- Backstage reaches the API. In mode `none`, which is the default, direct access also works. In mode `secret-header`, a direct call gets 403.
- A grounded answer has usable citations. A question that the documents cannot support gets a
  refusal. Feedback is recorded.
- A stale, missing or unreadable last complete sync does not block:
  answers still return, marked as stale. A failed status read reports an unknown index age.
- A source sync handles a partial failure or an overlap safely.
- You also have proof for alert delivery.
- You also have proof for audit and log retention.
- You also have proof for feedback expiry.
- You also have proof for cost tag attribution.
- You also have proof for a manual restore and re-index drill.

The Backstage host route, the sidebar, the Backstage backend and the authentication settings have their own guide.
We also run the operational-readiness drill from the runbook.

Where it lives:

| What | Where |
|---|---|
| Stale marker | `index.stale: true` |
| Modes `none` and `secret-header` | ADR-0019, ADR-0020; [what that means](system/system-map.md#read-this-first-access-and-status) |
| Backstage plugin guide | `frontend/packages/backstage-plugin-rag/README.md` |
| Readiness drill | [RUNBOOK.md](RUNBOOK.md) |

## Risks to manage

| Severity | Finding | Required response |
|---|---|---|
| High | A successful CDK deployment proves infrastructure creation, not source correctness, shared-secret authentication, freshness, or answer quality. | Do the checks above before access opens; do not label a deployed stack as production-ready. |
| High | In mode `none` the API has no authentication and no IP allowlist; the Backstage plugin is not document-level authorization. | Index only employee-readable projects and spaces configured for import; do not claim SSO/ACL enforcement that is not implemented. |
| High | The cost-allocation tag and budget take time to start and can be inactive at first. | Activate and verify the tag in Cost Explorer; retain the Daily question cap and the Spend stop as independent controls. |
| Medium | Real source onboarding can introduce stale, withdrawn, or mis-scoped content. | Start with a small text corpus and exercise pause, deletion, and re-index workflows before broadening scope. |
| Medium | The Backstage plugin is package-tested but not yet proven in the destination host. | Install the exact tarball, test logged-out denial and the authenticated Backstage backend, and record the actual egress before access opens. |
| Deferred | Attachments and per-document ACLs are intentionally absent. | Do not index content that needs them. |

## What `env=prod` protects

The production job deploys with `--context env=prod`. It turns on 2 protections:

- **Termination protection** on the stacks, so an accidental `cdk destroy` fails.
- **`RETAIN`** on every data store: the corpus bucket, SystemStateTable, the S3 Vectors bucket and
  index, the Knowledge Base, and the feedback and conversation tables. A stack replacement then keeps your data.

## Stop conditions and rollback

Stop and investigate if any of these differ from the reviewed values. Do not continue. The values are the account
and Region, the list of stacks, the model ARN, the origin, the source scope and the diff.

To contain answering, use the Spend stop. Pause ingestion when you doubt the
integrity of the corpus. Before you consider any destructive action, roll back to the compatible
configuration or endpoint.

Do not destroy production resources to recreate them. `RETAIN` is not a backup. Test a re-index or a
manual restore before you depend on it.

## After a failed first production deploy (for the Deployer)

CloudFormation rolls back the failed
stack to `ROLLBACK_COMPLETE`. Production stacks keep some resources after a rollback (`RemovalPolicy.RETAIN` in `infra/`):

| Stack | Resources kept in production |
|---|---|
| `RagIngestionStack` | `CorpusBucket`, `FreshnessTable` (SystemStateTable, ADR-0024), the S3 Vectors `VectorBucket` and `VectorIndex`, the Knowledge Base role, the Knowledge Base **`rag-s3v-kb`** and its data sources, `GitlabToken`, `ConfluenceToken` |
| `RagRetrievalStack` | `FeedbackTable`, `ConversationTable` (it holds question text), the log group **`/rag/audit-retrieval`** |

The 2 names in bold are fixed, and so are the names of the data sources (`rag-s3v-kb-s3-<prefix>-sem`). A second deploy
fails while they exist. All other names are generated, so a second deploy creates new ones beside the old ones.

Before deletion, identify each retained resource and verify its contents. Stop and obtain the Owner's decision
if it contains data or its contents are unknown. Confirm the backup and recovery plan before deleting any retained resource.
To deploy again:

1. Turn off termination protection on the failed stack, then delete it:
   `aws cloudformation update-termination-protection --no-enable-termination-protection --stack-name <failed stack> --region eu-west-1`,
   then `aws cloudformation delete-stack --stack-name <failed stack> --region eu-west-1`.
2. Delete the kept resources with a fixed name only after the checks and Owner's authorization above.
3. The deployer restarts at `DEPLOYER.md` section 4, step 2.

## Teardown

Do not tear down production to recreate it. To delete it on purpose, first turn off termination
protection. Then empty the S3 Vectors index (it deletes only when empty) and the `RETAIN`
buckets by hand. A dev account has neither protection: delete the S3 Vectors index first, then
`pnpm exec cdk destroy RagRetrievalStack RagIngestionStack` removes it. [RUNBOOK.md](RUNBOOK.md), "Teardown (dev)", has the commands.
