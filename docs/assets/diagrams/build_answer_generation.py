"""Builds answer-generation.svg: one question on AWS, from the Backstage plugin to the audit record.

Labels follow src/modules/answer-path/answer-path.ts (step order), src/compose.ts, src/implementations/**,
infra/retrieval-stack.ts, infra/constructs/query-api-construct.ts and infra/api-protection.ts.
Run: python3 docs/assets/diagrams/build_answer_generation.py (PNG: see poster.py).
"""
from __future__ import annotations

from poster import GREEN, MUTED, Poster

W, H = 1900, 1150
p = Poster(W, H)
p.header("Answer Generation: One Question to One Grounded Answer",
         "Backstage plugin, API Gateway, 1 query Lambda run: fixed steps, 1 search, 1 answer check",
         "Steps in answer path order (src/modules/answer-path/answer-path.ts). No Knowledge Base call on the question path (D-235).",
         execution_key=False)

# Outside AWS.
p.box(14, 280, 142, 76, stroke="#8C9BAD")
p.text(85, 304, ["Backstage", "frontend plugin", "and backend plugin"], size=13, weight="first-bold", anchor="middle", gap=17)

p.cloud(170, 112, 1712, 1023)

# Entry.
p.panel(190, 158, 300, 744, "Entry", "1 API, 1 query Lambda")
p.icon("AmazonAPIGateway", 205, 245, 44)
p.text(259, 260, ["Amazon API Gateway", "REST, REGIONAL, stage prod", "POST /query, POST /feedback", "3 req/s, burst 10"],
       size=13, weight="first-bold", gap=16)
p.chip(205, 400, 272, 118, ["apiProtection (CDK context)", "none (default, ADR-0020): no", "authentication",
                            "secret-header (ADR-0020): only", "requests with x-rag-shared-secret;",
                            "Secrets Manager ProxySecret"])
p.icon("AWSLambda", 205, 550, 44)
p.text(259, 563, ["AWS Lambda QueryFn", "Node 24, 25 s, 512 MB,", "reserved concurrency 20"], size=13, weight="first-bold",
       gap=16)
p.arrow([(156, 300), (180, 300), (180, 267), (203, 267)], "control", "POST /query", at=(85, 385))
p.arrow([(227, 289), (227, 396)], "control")
p.arrow([(227, 518), (227, 548)], "control")
p.pill(205, 690, 272, "No agent loop (D-142)")
p.text(212, 750, ["1 question: 1 search and 1 answer,", "then 1 grounding check. No retry loop."], size=12, color=MUTED, gap=15)
p.arrow([(227, 594), (227, 650), (500, 650), (500, 276), (523, 276)], "control", "1 run per question", at=(370, 650))

# The answer path steps.
p.panel(510, 158, 720, 744, "QueryFn: the steps of 1 question", "Every question takes the same steps")
A = [(245, 62, ["1  API entry checks", "secret-header mode: x-rag-shared-secret;", "origin, content type, body"]),
     (321, 62, ["2  Freshness check", "SystemStateTable: index age from", "Last complete syncs; stale over 48 h"]),
     (397, 62, ["3  Cost guard", "SystemStateTable: Spend stop (strong", "read), then 1 conditional day counter"]),
     (473, 47, ["4  Open the Conversation", "ConversationTable: the last 6 turns"])]
B = [(245, 108, ["5  Generate (ConverseGeneration)", "follow-up: Converse rewrites the question",
                 "InvokeModel: the question embedding", "S3 Vectors QueryVectors: hybrid, top k 12",
                 "optional Rerank in eu-central-1", "Converse with the input-output guardrail"]),
     (367, 78, ["6  Answer policy: AnswerPolicy.finalise", "the 1 grounding check: ApplyGuardrail on",
                "source, query and answer; optional", "Non-answer check (Converse)"]),
     (459, 47, ["7  Record the turn", "ConversationTable: put the turn"]),
     (520, 62, ["8  Audit record", "CloudWatch Logs /rag/audit-retrieval,", "30 days; a failed write returns 502"])]
for y, h, lines in A:
    p.chip(525, y, 320, h, lines)
for y, h, lines in B:
    p.chip(880, y, 340, h, lines)
for (y1, h1, _), (y2, _, _) in zip(A, A[1:]):
    p.arrow([(685, y1 + h1), (685, y2 - 2)], "control")
for (y1, h1, _), (y2, _, _) in zip(B, B[1:]):
    p.arrow([(1050, y1 + h1), (1050, y2 - 2)], "control")
p.arrow([(845, 496), (862, 496), (862, 280), (878, 280)], "control")
p.chip(880, 596, 340, 62, ["Response", "answer, citations, index status", "(stale, partial), session id"], fill="#EEF7EC", stroke=GREEN)
p.arrow([(1050, 582), (1050, 594)], "control")
p.text(555, 640, ["A refusal (cap reached, Spend stop, no grounded", "answer) ends the steps early with its own status."],
       size=11, color=MUTED, gap=13)
# Feedback path.
p.text(525, 712, "Feedback", size=15, weight="bold")
p.chip(525, 726, 210, 62, ["POST /feedback", "QueryFn puts 1 verdict in", "FeedbackTable (TTL 30 days)"])
p.chip(750, 726, 200, 62, ["FeedbackTable stream", "new and old images", "feeds the Pipe"])
p.chip(965, 726, 255, 62, ["EventBridge Pipe", "1 email per report", "thumbs-down only, no daily cap"])
p.arrow([(735, 757), (748, 757)], "control")
p.arrow([(950, 757), (963, 757)], "control")
p.text(650, 830, ["The feedback email is a thumbs-down notice to the Owner.", "It never changes an answer."], size=11,
       color=MUTED, gap=13)

# Data and models.
p.panel(1250, 158, 620, 744, "Data and models", "Called by QueryFn; built by the sync and by CDK", tint="#E3F4D7",
        border="#7AA116")
p.service("AmazonSimpleStorageServiceS3Vectors", 1264, 248, ["Amazon S3 Vectors index", "QueryVectors, hybrid: vector",
                                                              "plus full-text search"], size=44)
p.service("AmazonBedrock", 1264, 330, ["Amazon Bedrock runtime", "InvokeModel: embedding model", "Converse: application inference",
                                       "profile, a copy of the eu. modelArn", "Rerank: eu-central-1, optional"], size=44)
p.service("AmazonBedrockGuardrails", 1264, 450, ["Amazon Bedrock Guardrails", "input-output guardrail in Converse;",
                                                 "grounding guardrail via ApplyGuardrail"], size=44)
p.service("AmazonCloudWatchLogs", 1264, 545, ["Amazon CloudWatch Logs", "/rag/audit-retrieval, 30 days"], size=44)
p.arrow([(1220, 270), (1262, 270)], "data")
p.arrow([(1220, 340), (1262, 340)], "data")
p.arrow([(1220, 430), (1240, 430), (1240, 472), (1262, 472)], "data")
p.arrow([(1220, 567), (1262, 567)], "data")
NOTES = (240, ["Models are configuration:", "context modelArn,", "nonAnswerCheckModelArn,", "embeddingModelArn,", "rerankerModelArn."]), \
        (352, ["EU only: assertEuModelArn", "refuses a non-eu. profile;", "Rerank runs in eu-central-1,", "eu-west-1 has none."]), \
        (452, ["Grounding needs all 3 inputs:", "source, query and answer."])
for y, lines in NOTES:
    p.text(1590, y + 14, lines, size=12, color=MUTED, gap=15)
p.pill(1580, 540, 280, "1 answer check: finalise")

p.icon("AmazonDynamoDB", 1264, 622, 40)
p.text(1314, 648, "Amazon DynamoDB tables", size=15, weight="bold")
TABLES = ((1264, 676, ["SystemStateTable", "Spend stop, day counter,", "last syncs, sync locks"]),
          (1567, 676, ["ConversationTable", "the last 6 turns of a session,", "TTL 24 h after the last turn"]),
          (1264, 750, ["FeedbackTable", "verdicts, TTL 30 days, stream"]))
for x, y, lines in TABLES:
    p.chip(x, y, 290, 62 if len(lines) == 3 else 47, lines, stroke="#C925D1")
p.arrow([(540, 520), (540, 668), (1240, 668), (1240, 707), (1262, 707)], "data", "steps 2 to 4 and 7", at=(960, 668))
p.arrow([(630, 788), (630, 880), (1240, 880), (1240, 773), (1262, 773)], "data", "verdict", at=(960, 880))

# Observability and cost band.
p.box(190, 1010, 1680, 112, fill="#FFF4EC", stroke="#F0A05A", width=2)
p.text(210, 1048, "Observability", size=21, weight="bold")
p.text(210, 1074, ["Alarms, budgets and", "the feedback email"], size=14, color=MUTED, gap=18)
p.service("AmazonCloudWatch", 470, 1036, ["Amazon CloudWatch", "13 alarms: 4 QueryApi, 5 Observability,",
                                          "FeedbackNotifyDlq, 3 cost"])
p.text(930, 1040, ["AWS Budgets: monthly 100 % actual sends to", "BudgetAlarmTopic; the Budget watcher Lambda",
                   "sets the Spend stop in SystemStateTable;", "other budget notices go to OpsAlerts"], size=13, gap=17)
p.service("AmazonSimpleNotificationService", 1450, 1036, ["Amazon SNS OpsAlerts", "email to the Owner"])
p.arrow([(1260, 1060), (1448, 1060)], "monitor", "alarm actions", at=(1355, 1065))
p.arrow([(1100, 804), (1100, 1000), (1478, 1000), (1478, 1034)], "monitor", "thumbs-down email",
        at=(1560, 995))
p.arrow([(1050, 582), (1050, 590)], "control")

p.save("answer-generation", "Answer generation on AWS: the Backstage plugin calls API Gateway; 1 query Lambda run checks "
       "freshness, the cost guard, and the conversation, then searches S3 Vectors, calls Converse "
       "with a guardrail, passes the 1 grounding check and writes the audit record")
