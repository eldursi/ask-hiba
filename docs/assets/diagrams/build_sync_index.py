"""Builds sync-index.svg: the index phase of the sync on AWS (the queue, IndexSource, the Knowledge Base job).

Labels follow infra/constructs/index-machine.ts, sync-timing.ts, ingestion/handlers/index-consumer.ts,
ingestion/handlers/accept-index-request.ts and ingestion/handlers/finalise-index.ts. Run: python3 docs/assets/diagrams/build_sync_index.py
(PNG: see poster.py).
"""
from __future__ import annotations

from poster import EXEC, GREEN, MUTED, RED, Poster

W, H = 1900, 1150
p = Poster(W, H)
p.header("Index Phase: From Index Request to Last Complete Sync",
         "1 shared queue; 1 IndexSource run per index request; 1 active ingestion job per Knowledge Base",
         "State names as in the synthesized IndexSource definition (ADR-0022)")

# The import phase, outside this picture.
p.box(14, 410, 142, 70, stroke=EXEC, width=2, dash="8 5")
p.text(85, 436, ["ImportSource", "SendIndexRequest", "1 per safe import"], size=12, weight="first-bold", anchor="middle", gap=15)

p.cloud(170, 112, 1712, 1023)

# Handoff: queue and consumer.
p.panel(190, 158, 300, 744, "Handoff", "1 shared queue, 1 consumer")
p.service("AmazonSimpleQueueService", 220, 290, ["Amazon SQS", "index requests,", "visibility 180 s,", "kept 14 days"],
          size=48, where="below")
p.service("AmazonSimpleQueueServiceQueue", 386, 296, ["DLQ", "after 5", "receives"], size=36, where="below")
p.arrow([(268, 314), (384, 314)], "control")
p.service("AWSLambda", 220, 470, ["Consumer Lambda", "batch 1, 30 s;", "starts run", "<source>-<importId>"], size=48,
          where="below")
p.arrow([(244, 420), (244, 468)], "control")
p.pill(205, 640, 270, "Duplicate request: no new run")
p.text(212, 700, ["Same run name and input: nothing new.", "Same name, other input: the message", "fails and SQS retries it."],
       size=12, color=MUTED, gap=15)
p.arrow([(156, 445), (180, 445), (180, 314), (218, 314)], "control", "index request", at=(85, 395))

# IndexSource: 1 run per index request, 1 box per run.
p.panel(510, 158, 760, 744, "IndexSource - 1 run per index request", "1 reusable definition, 24 h timeout")
for y, src in ((250, "gitlab"), (590, "confluence")):
    p.execution(520, y, 740, 300, "IndexSource run", f"run {src}-<importId>, 1 per index request")
    p.chip(530, y + 58, 220, 55, ["AcceptIndexRequest", "acceptance Lambda: moves", f"lock#{src} import# to index#"])
    p.chip(765, y + 58, 230, 55, ["StartIngestionJob", "Conflict, Quota, Throttling:", "retried 10 x, 60 s to 30 min"])
    p.chip(1010, y + 58, 240, 55, ["SaveJobIdOnLock", f"saves indexJobId on lock#{src}", "(DynamoDB updateItem)"])
    p.chip(1010, y + 128, 80, 55, ["WaitJob", "60 s, then", "GetJob"])
    p.chip(1104, y + 128, 146, 55, ["GetJob", "until COMPLETE, FAILED,", "STOPPED; no poll limit"], size=11)
    p.text(1010, y + 207, ["a transient GetJob error", "goes back to WaitJob"], size=11, color=MUTED, gap=13)
    p.chip(765, y + 128, 230, 55, ["CheckJobAndOutcome", "an ended job goes to", "FinaliseResult, then its outcome"])
    p.chip(530, y + 128, 220, 55, ["FinaliseResult", "Lambda: commit or release", "(outcomes: right panel)"])
    p.chip(530, y + 198, 220, 55, ["Done (Succeed)", "indexed, superseded or", "import incomplete"], fill="#EEF7EC", stroke=GREEN)
    p.chip(765, y + 198, 230, 55, ["NotifyIndexFailed, IndexFailed", "SNS OpsAlerts: ask-hiba sync:", "index failed"], fill="#FDECEA", stroke=RED)
    p.text(530, y + 272, ["Accept, SaveJobIdOnLock or FinaliseResult Lambda error: NotifyIndexFailed. A start error or an",
                          "unreadable status goes to FinaliseResult, which releases or keeps the lock."],
           size=11, color=MUTED, gap=13)
    p.arrow([(750, y + 85), (763, y + 85)], "control")
    p.arrow([(995, y + 85), (1008, y + 85)], "control")
    p.arrow([(1050, y + 113), (1050, y + 126)], "control")
    p.arrow([(1090, y + 145), (1102, y + 145)], "control")
    p.arrow([(1102, y + 167), (1092, y + 167)], "control")
    p.arrow([(1227, y + 183), (1227, y + 191), (955, y + 191), (955, y + 185)], "control")
    p.arrow([(765, y + 148), (752, y + 148)], "control")
    p.arrow([(752, y + 165), (763, y + 165)], "control")
    p.arrow([(790, y + 183), (790, y + 190), (640, y + 190), (640, y + 196)], "control")
    p.arrow([(900, y + 183), (900, y + 196)], "control")
p.arrow([(268, 494), (340, 494), (340, 244), (640, 244), (640, 248)], "control", "StartExecution", at=(340, 455))
p.arrow([(340, 494), (340, 575), (640, 575), (640, 588)], "control")

# Bedrock Knowledge Base.
p.panel(1290, 158, 290, 744, "Indexing into Bedrock", "1 ingestion job per data source", tint="#E3F4D7", border="#7AA116")
p.service("AmazonBedrock", 1302, 238, ["Amazon Bedrock", "Knowledge Base", "ask-hiba-docs"], size=48)
p.text(1304, 830, ["1 active ingestion job per Knowledge", "Base (Service Quotas default 1,", "not adjustable)"],
       size=11, weight="bold", gap=14)
for y, prefix in ((366, "gitlab"), (426, "confluence")):
    p.box(1302, y, 266, 48, stroke="#7AA116", r=8)
    p.icon("AmazonSimpleStorageServiceBucketWithObjects", 1310, y + 8, 32)
    p.text(1350, y + 20, ["S3 data source", f"ask-hiba-docs-{prefix}-sem"], size=12, weight="first-bold", gap=16)
p.service("AmazonSimpleStorageServiceBucketWithObjects", 1302, 580, ["Amazon S3 corpus", "bucket: reads gitlab/,", "confluence/"],
          size=40)
p.text(1304, 672, ["SEMANTIC chunking: 512 tokens,", "buffer 1, breakpoint 95", "Embedding model from embeddingModelArn,",
                   "Titan Text Embeddings V2 in dev, 1024"], size=11, gap=14)
p.service("AmazonSimpleStorageServiceS3Vectors", 1302, 750, ["Amazon S3 Vectors", "vector index"], size=48)
p.arrow([(1322, 580), (1322, 562), (1500, 562), (1500, 476)], "data")
p.arrow([(1326, 730), (1326, 748)], "data", "embeddings", at=(1420, 742), anchor="start")
p.arrow([(1260, 300), (1282, 300), (1282, 390), (1300, 390)], "control", ["StartIngestionJob,", "GetIngestionJob"], at=(1297, 322), anchor="start")
p.arrow([(1260, 640), (1286, 640), (1286, 450), (1300, 450)], "control", ["StartIngestionJob,", "GetIngestionJob"], at=(1297, 520), anchor="start")

# FinaliseResult outcomes.
p.panel(1600, 158, 270, 744, "FinaliseResult", "outcome, source lock, email")
p.chip(1612, 240, 246, 112, ["indexed", "job COMPLETE, 0 failed documents,", "import complete: 1 transaction",
                             "writes the Last complete sync and", "deletes the lock, then the",
                             "LastCompleteSyncUpdated metric"], fill="#EEF7EC", stroke=GREEN)
p.chip(1612, 366, 246, 96, ["released, no email", "superseded: a newer import", "is already recorded",
                            "importIncomplete: the Last", "complete sync stays"])
p.chip(1612, 476, 246, 82, ["released, 1 email", "jobFailed, documentsFailed,", "startRejected (no active job",
                            "on this source's data source)"], fill="#FDECEA", stroke=RED)
p.chip(1612, 572, 246, 112, ["retained, 1 email: lock kept", "uncertainStart, activeJob,", "unreadableStatus,",
                             "inspectionFailed; the next", "AcquireSourceLock recovers it", "after 1 Bedrock read"],
       fill="#FDECEA", stroke=RED)

# Source lock and Last complete sync.
p.box(560, 915, 700, 80, stroke="#C925D1", width=2)
p.icon("AmazonDynamoDB", 572, 927)
p.text(640, 935, ["Amazon DynamoDB FreshnessTable: lock#<source>, source#<source>",
                  "AcceptIndexRequest: lock to index#<run>, expiry start + 24 h; SaveJobIdOnLock: indexJobId",
                  "FinaliseResult writes source#<source> and deletes the lock in 1 transaction"],
       size=13, weight="first-bold", gap=19)
p.arrow([(535, 902), (535, 955), (558, 955)], "control", ["move, record,", "commit or release"], at=(420, 930))

# Observability band.
p.box(190, 1010, 1680, 112, fill="#FFF4EC", stroke="#F0A05A", width=2)
p.text(210, 1048, "Observability", size=21, weight="bold")
p.text(210, 1074, ["Freshness per source and", "1 email per failed run"], size=14, color=MUTED, gap=18)
p.service("AmazonCloudWatch", 560, 1036, ["Amazon CloudWatch", "SourceFreshnessAlarm per source (22 h); QueueAge,",
                                          "Dlq; IndexSource timed out, aborted;", "KbIngestionFailure"])
p.service("AmazonSimpleNotificationService", 1400, 1036, ["Amazon SNS OpsAlerts", "email to the Owner"])
p.arrow([(1030, 1060), (1398, 1060)], "monitor", "alarm actions", at=(1200, 1065))
p.arrow([(995, 815), (1278, 815), (1278, 1000), (1428, 1000), (1428, 1034)], "monitor", "NotifyIndexFailed email", at=(1500, 995))
p.arrow([(528, 745), (505, 745), (505, 1005), (588, 1005), (588, 1034)], "monitor", "LastCompleteSyncUpdated",
        at=(400, 985))

p.save("sync-index", "Index phase of the sync on AWS: an index request goes through SQS and a consumer Lambda to 1 "
       "IndexSource run, which starts 1 Bedrock ingestion job, polls it, and lets FinaliseResult commit the Last "
       "complete sync or release or keep the source lock")
