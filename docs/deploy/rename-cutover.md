# Rebuild the production stacks under the service name

Production runs the legacy stacks `RagDocsStack`, `RagRetrievalStack` and `RagIngestionStack`. This procedure deletes them and deploys `AskHibaIngestionStack` and `AskHibaRetrievalStack`. It has downtime and does not migrate conversations, feedback, audit records, question counters or source state.

The Owner chooses which retained resources stay and approves the deletion and the new deployment diff. A person handles every source token.

Do not start deletion until the new code passes the green checkpoint, the documentation artifact is available, the Backstage configuration change is ready, and the dev deployment checks pass.

The production deployment route remains the protected manual GitLab pipeline. The person with AWS admin rights performs deletion with the CloudFormation API, because the deploy identity cannot delete stacks.

## Record the resource decisions

1. Confirm the AWS account with `aws sts get-caller-identity` and set the Region to `eu-west-1`. Define the exact stack set once for both inventory and deletion:

   ```bash
   LEGACY_STACKS=(RagDocsStack RagRetrievalStack RagIngestionStack)
   ```

2. For each existing name in that array, read its deployed template with `aws cloudformation get-template --stack-name "$OLD_STACK" --region eu-west-1`, and its physical resources with `aws cloudformation list-stack-resources --stack-name "$OLD_STACK" --region eu-west-1`.
   Match every resource whose template has `DeletionPolicy: Retain` to its physical ID.
   Record absent stacks explicitly and remove only those names from the array. Do not infer retention from the new source code.
3. Record a keep-or-delete decision for every retained resource, its dependencies and its data. Include tables, source secrets, Corpus bucket versions, documentation bucket, vector bucket and index, Knowledge Base, data sources, IAM role, log groups and KMS keys.
   Keeping encrypted invocation logs requires keeping their KMS key. Retained resources continue to incur charges.
4. Identify the retained Knowledge Base named `ask-hiba-docs`. It must be deleted before the replacement can create that same name.
   Other retained resources with changed or generated names can stay in the account without a stack if the Owner approves their cost and retention.
   If account-wide Bedrock invocation logging is enabled, check it separately, because it belongs to the account and Region.
5. Record the old deployment configuration, source-code revision and site artifact for recovery, without copying source tokens.
   Confirm the recovery choice below and obtain the Owner's written approval before continuing.

## Delete and rebuild

1. Start the maintenance window, stop new Backstage requests, set the Spend stop and disable the import schedules. Wait for every sync and Knowledge Base ingestion job to finish. Use the source and sync procedures in [Operations](../operations.md#stop-the-sync).
   Rebuilding `FreshnessTable` resets the Daily question cap counters and the Spend stop, so the new deployment needs an explicit readiness check before user access opens.
2. Disable termination protection, then delete each existing legacy stack in the array's order. Wait for each deletion before starting the next.
   We do not check the order against the legacy stack dependencies, so read the stack events if a deletion fails on a dependency:

   ```bash
   for OLD_STACK in "${LEGACY_STACKS[@]}"; do
     aws cloudformation update-termination-protection --no-enable-termination-protection \
       --stack-name "$OLD_STACK" --region eu-west-1 || break
     aws cloudformation delete-stack --stack-name "$OLD_STACK" --region eu-west-1 || break
     aws cloudformation wait stack-delete-complete --stack-name "$OLD_STACK" --region eu-west-1 || break
   done
   ```

   Stop on any failure and read that stack's events. Do not continue deletion after an unsuccessful wait.
3. Delete only the retained resources approved for deletion. Delete Knowledge Base data sources before deleting their vector index, then delete the Knowledge Base.
   Do not delete a kept resource's role or encryption key.
   Keep the inventory as the cleanup record and confirm the fixed Knowledge Base name is available.
4. Review the new production configuration with `docsSite=true` and the 2 stacks `AskHibaIngestionStack` and `AskHibaRetrievalStack`. Run the protected review job, approve its diff, and run the protected deploy job with that review artifact and its site build.
   A person supplies source credentials to the new secrets using the normal [handover procedure](hand-over.md#put-the-tokens-into-their-secrets).
5. Run a full sync of each configured source, wait for indexing to complete, and check one cited answer. Confirm fresh source records and the desired Spend stop setting.
   The new stacks do not use kept stores that belong to no stack. Metric history from before the cutover stays in the old namespaces `RagSystem/Query` and `RagCostControl`. The new stacks write to `AskHiba/Query` and `AskHiba/CostControl`.
6. Confirm the new SNS email subscription. The topic display name is `ask-hiba-ops-alerts`, and its physical topic name is generated. Send the alarm test described in [Release checks](../release-checks.md) and confirm delivery.
7. Read the 2 SSM URL parameters. Verify docs with `node scripts/check-docs.mjs --url <docs-url>` using the deployed site build, and inspect navigation, search and fonts in a browser.
8. Update the Backstage plugins, `askHiba` configuration key and query URL value together. Check a new question and a follow-up through `x-ask-hiba-session-id`, then run the live checks in [Release checks](../release-checks.md).
   Treat all live checks as checks to run after the rebuild, because [Status and risks](../system/status-and-risks.md#what-runs-where) records that we do not know which ran in the legacy production stacks.
   The Owner opens user access after the existing authentication and evaluation requirements are settled.

## Recovery and dev rehearsal

Before deletion, cancelling the cutover leaves the running stacks and their data in place.

After deletion, redeploying a code revision alone does not restore retained tables, buckets or a Knowledge Base to stack ownership. This repository has no tested resource-import recovery procedure.

If the new deployment fails, keep access closed, retain the inventory and stack events, and stop for the Owner's recovery decision.

A rebuild of the legacy revision requires its approved CI configuration, source credentials and a full sync. It does not restore deleted feedback or conversations.

For dev rehearsal, use a checkout of the legacy revision and its recorded deployment name to follow [Tear down the dev stacks](../operations-change-and-recover.md#tear-down-the-dev-stacks). That procedure handles data-source deletion policies and the vector index.

Read the legacy revision's helper to see whether it has a destroy mode. This page does not confirm one. Calculate the legacy suffix with that revision's helper, because long branch names use different suffixes under the 16-character limit.

Destroy the old docs stack if present. Then return to this code, build the site and deploy through `deploy-dev.sh` with `docsSite=true`.

Read both scoped parameters, run the docs verifier, inspect the site in a browser, and check query, feedback and a follow-up with the renamed header.
