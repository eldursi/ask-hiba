---
layout: default
---

<div class="sec">8 · Feedback and observability</div>

# Phase 4: gathering feedback

<div class="w-map"><CoreMap focus="ops" :step="0" /></div>

<style>.w-map { width: 800px; margin: 0 auto; }</style>

<!--
So now that people can ask questions, how do we know if the answers are actually useful?

That's phase 4, gathering feedback.

It's this band, inside the orange dashed box, and it sits under all 3 phases.

A thumbs-down is saved in a DynamoDB table, FeedbackTable.

An EventBridge Pipe reads that table's stream of changes, keeps only the thumbs-downs, and sends each one to an SNS topic.

CloudWatch alarms go to the same topic.

So I hear from people and from the system in the same inbox.

Let's walk through what happens when someone reports a problem.

**Not spoken:**
- Alarms cover import, indexing, answering, audit delivery and cost; each has a RUNBOOK row.
- The production alert address is still a placeholder; the production configuration check refuses to deploy with it.
- The band shows the EventBridge Pipe (deployed to dev, not to production): FeedbackTable stream to the Pipe, the Pipe to the OpsAlerts SNS topic; CloudWatch alarms go to the same topic.

**Reference (not spoken):**
- No trace on this slide (owner 2026-12-03: the zoomed trace duplicated the next slide); the next slide, FeedbackWalk.vue, walks the hops.
- Sources: components/anim/CoreMap.vue; infra/constructs/query-api-construct.ts:284-289 (POST /feedback on the query Lambda); infra/retrieval-stack.ts:74-82 (FeedbackTable and its stream); infra/constructs/feedback-notify-construct.ts:49-66 (the EventBridge Pipe and its filter, verdict = down); infra/ingestion-stack.ts:58-64 (OpsAlerts and its email subscription); infra/constructs/observability-construct.ts; docs/RUNBOOK.md:57-81; deployment/production.json; infra/deployment-config.ts:260-261.
-->

---
layout: default
clicks: 6
---

<div class="sec">8 · Feedback and observability</div>

# Giving feedback through Backstage

<div style="width: 900px; margin: 0 auto"><FeedbackWalk :step="$clicks" /></div>

<!--
So, under each answer there's a thumbs-up, and a thumbs-down called "report a problem", with an optional category and a comment.

The report only goes when you press "Send report".

Nothing changes automatically, because it's a signal to a person.

[click] The report goes to the API with the answer's trace id, into the same Query Lambda.

[click] There's one item per answer in the FeedbackTable.

A thumbs-up is stored, and that's all.

[click] Every change goes onto the table's stream.

[click] That's where the Pipe from the map comes in: it reads that stream.

It has one filter, which is that the verdict is down.

So only thumbs-downs get through, and there's no code of ours in this step.

[click] The Pipe then publishes each report straight to the OpsAlerts SNS topic.

So that's one report, one email, with no daily cap.

The requirement was simple, so I kept the design simple.

The trade-off is that a flood of thumbs-downs means a flood of emails.

And if a delivery keeps failing, after 3 tries it goes to a dead-letter queue, and that queue has an alarm.

[click] The email has the trace id, the time, the category and the comment.

It never has the question or the answer.

For now it comes to me, and later it'll go to the team that owns the system.

This version is deployed to dev, but not to production.

So now you've got an email with a trace id.

What do you do with it?

**Not spoken:**
- The visual matches (deck updated 2026-12-03): click 4 the Pipe with its 1 filter, click 5 the Pipe publishing to OpsAlerts, click 6 the email. The CoreMap ops band also shows the Pipe.
- Feedback email Pipe (2026-12-03, deployed to dev, not to production): 1 filter (`NewImage.verdict = down`), 1 email per report, no cap, 3 tries or 1 hour, then `FeedbackNotifyDlq` with `FeedbackNotifyDlqAlarm` (`infra/constructs/feedback-notify-construct.ts`). It replaced a Lambda that batched reports and capped them at 25 emails a day. Mention that only if asked.
- Deploy status, checked read-only 2026-12-03 (coordinator): The feedback Pipe is deployed to dev, not to production. The dev account has 1 EventBridge Pipe, state RUNNING. A live check in dev the same day (another session's uncommitted decision-log note) sent 6 thumbs-downs and got 6 emails, 0 failures, empty DLQ. Say nothing about production.
- Accepted risk: with API protection `none`, anyone with the URL could send many thumbs-downs, and each is an email.
- Email body: report, traceId, timestamp, category, comment; subject is always "AWS Notification Message". A repeated thumbs-down sends again.
- Feedback items expire after 30 days. Nobody owns reviewing feedback yet: an open operational decision.

**Reference (not spoken):**
- Backstage: the thumbs-up posts verdict up at once; "report a problem" opens category chips and a comment box, and "Send report" posts verdict down (D-271) (frontend/packages/backstage-plugin-rag/src/chat/FeedbackControl.tsx). The Backstage backend plugin forwards POST /api/rag/feedback to the API (frontend/packages/backstage-plugin-rag-backend/src/router.ts).
- Categories: not-factually-correct, outdated, missing-source, other; a category only with verdict down; comment up to 2,000 characters (src/modules/interfaces/feedback.ts:11; src/modules/serving/feedback-handler.ts).
- Route: POST /feedback integrates the query Lambda (infra/constructs/query-api-construct.ts:284-289; synth QueryApifeedbackPOST -> QueryApiQueryFn). The Lambda may only PutItem on FeedbackTable (:152).
- Item: pk = traceId, 30-day TTL, a changed verdict overwrites (src/implementations/dynamo/dynamo-feedback.ts:1-12). Table: stream NEW_AND_OLD_IMAGES, TTL attribute ttl (infra/retrieval-stack.ts:74-82).
- The Pipe (CfnPipe, infra/constructs/feedback-notify-construct.ts:49-66): source the FeedbackTable stream, startingPosition LATEST, batchSize 1, maximumRetryAttempts 2 (3 tries), maximumRecordAgeInSeconds 3600, deadLetterConfig the DLQ; filter {"dynamodb":{"NewImage":{"verdict":{"S":["down"]}}}}; target OpsAlerts with inputTemplate FEEDBACK_EMAIL_TEMPLATE (:15-17: report, traceId, timestamp, category, comment; a missing field is ""); logConfiguration level ERROR. Wired in infra/retrieval-stack.ts:138.
- Failure handling: the DLQ is an SQS queue, 14-day retention, SQS-managed encryption (:30-34). FeedbackNotifyDlqAlarm fires when the queue has 1 or more visible messages in a 5-minute period (:70-75; ops-alarm.ts default comparison is greater than or equal). D-270: deployed to dev, not to production; it removed FeedbackNotifyFn, the daily cap of 25 and the notify-cap# keys.
- Email: OpsAlerts gets an email subscription from context opsAlertEmail; AWS sends a confirmation email first (infra/ingestion-stack.ts:58-64).
- Diagram: components/anim/FeedbackWalk.vue. The stream uses the official Amazon DynamoDB Stream resource icon (`public/aws-icons/AmazonDynamoDBStream.svg`). No official EventBridge Pipes icon is in the repo: the Pipe uses the Amazon EventBridge icon. Docs: docs/RUNBOOK.md, "Feedback emails"; D-270.
-->

---
layout: default
---

<div class="sec">8 · Feedback and observability</div>

# Where to look when an answer goes wrong

<div class="obs-audit">
  <div class="k">Audit record of a refusal · CloudWatch Logs Insights</div>
  <img class="obs-shot" src="/screenshots/audit-record.png" alt="CloudWatch Logs Insights result: the audit record of the Lisbon guest Wi-Fi question, outcome refused, steps no-evidence, 12 sources retrieved and none cited">
</div>

<style>
.obs-audit { margin-top: 16px; display: flex; flex-direction: column; align-items: center; }
.obs-shot { display: block; border: 2px solid var(--line); border-radius: 8px; }
.obs-audit .obs-shot { height: 405px; width: auto; }
</style>

<!--
I start from the trace id, because every response, every feedback email and every audit record carries it.

This is a real record, for a question the sample pages don't cover, about guest Wi-Fi at a Lisbon site.

It was refused, and the steps field says "no-evidence".

That means 12 chunks were retrieved, and none of them was cited.

So it's a coverage gap.

It's not the model ignoring a good chunk.

And because the record keeps the retrieval scores, I can tell a retrieval miss from a generation miss.

So that's the last of the 4 phases.

Let's put them all together.

**Not spoken:**
- Screenshot: trace 65e49e7f, 2026-12-02 23:07 UTC, log group `/rag/audit-retrieval`; same question and outcome as recorded trace 9c68d541.
- The audit record holds the question, outcome, steps, and the pages retrieved and cited with scores, as links. Not the answer text or chunk text. Kept 1 month.
- `contextUsagePercent` is the share of this turn's retrieved chunks that the answer cited: 1 cited of 12 is 8 %. A refusal reports 0, as here.
- Bedrock invocation logging (full prompts and answers) is opt-in and off by default.
- A CloudWatch dashboard shows trends from the same records: answered, refused, errors, latency p50 and p95, throttles.

**Reference (not spoken):**
- The screenshot shows trace 65e49e7f, 2026-12-02 23:07 UTC, log group /rag/audit-retrieval: steps [{step 0, no-evidence}], 12 retrieved, 0 cited; the sourceIp and sessionHash fields are left out of the picture (not marked). Same question and outcome as recorded trace 9c68d541 of 2026-11-30. The capture found records only from 2026-12-02 10:06 onward, so 9c68d541 was not in the log group.
- Audit record fields: src/modules/interfaces/audit-log.ts; toAuditRecord in src/modules/serving/handler.ts:233-275. Audit log group /rag/audit-retrieval, retention ONE_MONTH (infra/retrieval-stack.ts:85-89).
- Context usage: cited entries of `retrievedSources` over all entries, times 100, rounded (D-314).
- Dashboard widgets: infra/constructs/observability-construct.ts:122-155.
- Invocation logging: infra/constructs/invocation-logging-construct.ts (log group /rag/bedrock-invocations, KMS key, ONE_MONTH retention, data protection policy); opt-in at infra/retrieval-stack.ts:141-142; D-153. Demo conditions: the "Before the talk" note of the live demo.
- Conversation expiry: src/implementations/dynamo/dynamo-conversation-store.ts:4-12.
- Refusal record: .claude/reports/dev-answers-2026-11-30/audit-lisbon.json.
-->
