"""Builds sync-import.svg: the import phase of the sync on AWS (ImportSource, the importers, the corpus).

Labels follow infra/constructs/import-machine.ts, import-batch-steps.ts, importer-lambda.ts,
sync-timing.ts and ingestion/core/scope-run.ts (runScope) and ingestion/handlers/run-import.ts (runImport). Run: python3 docs/assets/diagrams/build_sync_import.py
(PNG: see poster.py).
"""
from __future__ import annotations

from poster import CONTROL, EXEC, GREEN, MONITOR, MUTED, RED, Poster

W, H = 1900, 1150
p = Poster(W, H)
p.header("Import Phase: Configured Content into the S3 Corpus",
         "1 ImportSource execution per source; 1 child execution per project or space; 3 endings",
         "State names as in the synthesized ImportSource definition (ADR-0022)")

# Source systems outside AWS.
p.text(85, 310, ["Source", "systems"], size=14, weight="bold", anchor="middle", color=MUTED)
for y, name, unit in ((340, "GitLab API", "configured projects"), (680, "Confluence API", "configured spaces")):
    p.box(14, y, 142, 56, stroke="#8C9BAD")
    p.text(85, y + 26, name, size=15, weight="bold", anchor="middle")
    p.text(85, y + 44, unit, size=12, anchor="middle", color=MUTED)

p.cloud(170, 112, 1712, 1023)

# Phase panel: 1 lane per source, 1 execution box per lane.
p.panel(190, 158, 1090, 744, "Import - 1 ImportSource execution per source",
        "1 reusable definition. No shared barrier.")
LANES = ((250, "gitlab", "GitLab", "project", 200), (590, "confluence", "Confluence", "space", 300))
for y, src, name, unit, rpm in LANES:
    p.icon("AmazonEventBridgeScheduler", 210, y + 30, 48)
    p.text(234, y + 98, ["Schedule", src, "03:00, 12:00", "UTC"], size=12, weight="first-bold", anchor="middle", gap=15)
    p.arrow([(263, y + 54), (288, y + 54)], "control")
    p.execution(290, y, 980, 300, "ImportSource execution", f'source = {src}; input {{"source": "{src}"}}')
    p.chip(300, y + 58, 152, 72, ["AcquireSourceLock", "acceptance Lambda:", f"take lock#{src},", "or Skipped"])
    # The Distributed Map and its children.
    p.box(467, y + 58, 378, 215, fill="#FFF7FB", stroke=EXEC, r=8, width=1.4)
    p.text(477, y + 76, "ImportProjectsOrSpaces", size=13, weight="bold")
    p.text(477, y + 93, [f"Distributed Map, 1 child per {unit};", "at most the concurrency setting at once"],
           size=12, color=MUTED, gap=15)
    for k in range(3):
        p.box(480 + 6 * k, y + 128 + 6 * k, 205, 62, fill="#FFFFFF", stroke=EXEC, r=6, width=1.1)
    p.text(500, y + 154, [f"child: 1 {unit}", "CallImporter, ImporterAnswer?,", "WaitForRetryAfter"], size=11,
           weight="first-bold", gap=14)
    p.icon("AWSLambda", 730, y + 123, 44)
    p.text(752, y + 182, [name, "importer", "Lambda, 15 min"], size=11, weight="first-bold", anchor="middle", gap=13)
    p.text(477, y + 222, ["each CallImporter call resumes from the state file;",
                          f"{rpm} requests/min to the source, split across the", "concurrent calls; ImportSafe? sends an", "unsafe child to MarkLockDraining"], size=11, color=MUTED, gap=13)
    p.arrow([(452, y + 94), (465, y + 94)], "control")
    p.arrow([(845, y + 85), (858, y + 85)], "control")
    # After the Map.
    p.chip(860, y + 58, 190, 55, ["CleanupRemovedContent", "cleanup Lambda, 15 min;", "repeats on more"])
    p.chip(860, y + 128, 190, 55, ["CheckCleanupAndResults", "checks the cleanup and", "import results"])
    p.chip(860, y + 198, 190, 55, ["SendIndexRequest", "SQS, 3 retries; the lock", "stays for IndexSource"],
           fill="#EEF7EC", stroke=GREEN)
    p.arrow([(955, y + 113), (955, y + 126)], "control")
    p.arrow([(955, y + 183), (955, y + 196)], "control")
    p.chip(1065, y + 58, 195, 55, ["MarkLockDraining", "draining = true, then", "WaitForDrain 960 s"])
    p.chip(1065, y + 128, 195, 45, ["ReleaseSourceLock", f"delete lock#{src} if owner"])
    p.chip(1065, y + 188, 195, 55, ["NotifyImportFailed", "SNS OpsAlerts: ask-hiba sync:", "import failed"], fill="#FDECEA", stroke=RED)
    p.text(1074, y + 262, "then ImportFailed", size=12, weight="bold", color=RED)
    p.arrow([(1050, y + 138), (1057, y + 138), (1057, y + 85), (1063, y + 85)], "control")
    p.arrow([(1050, y + 165), (1063, y + 165)], "control")
    p.arrow([(1162, y + 113), (1162, y + 126)], "control")
    p.arrow([(1162, y + 173), (1162, y + 186)], "control")
p.pill(800, 553, 236, "No cross-source barrier")

# Shared storage.
p.panel(1300, 158, 270, 744, "Storage", "Corpus, state files, tokens")
p.icon("AmazonSimpleStorageServiceBucketWithObjects", 1310, 238, 36)
p.text(1352, 253, ["Amazon S3 corpus", "bucket, versioned"], size=13, weight="first-bold", gap=15)
for y, prefix in ((300, "gitlab/"), (352, "confluence/")):
    p.box(1310, y, 250, 42, stroke="#7AA116", r=6, width=1.4)
    p.text(1320, y + 18, prefix, size=13, weight="bold")
    p.text(1320, y + 34, "documents + metadata files, indexed", size=11, color=MUTED)
p.box(1310, 404, 250, 92, stroke="#7AA116", r=6, width=1.4)
p.text(1320, 422, ["ingestion-state/<source>/", "<scope>.json: 1 state file per", "project or space (cursor, versions,", "saved listing, owner mark);",
                   "not indexed"], size=11, weight="first-bold", gap=15)
p.box(1310, 520, 250, 66, stroke="#DD344C", r=6, width=1.4)
p.icon("AWSSecretsManager", 1316, 530, 30)
p.text(1354, 541, ["AWS Secrets Manager", "GitlabToken, ConfluenceToken", "read by the importers"], size=11,
       weight="first-bold", gap=14)
p.pill(1310, 610, 250, "Only changed bytes written")

# The 3 endings.
p.panel(1590, 158, 280, 744, "3 endings", "of each ImportSource execution", tint="#E3F4D7", border="#7AA116")
p.chip(1602, 240, 256, 112, ["RequestSent (Succeed)", "safe import, complete or incomplete:",
                             "1 index request with importComplete", "and partial; the source lock stays",
                             "held for IndexSource; no email"], fill="#EEF7EC", stroke=GREEN)
p.arrow([(1730, 352), (1730, 386)], "control", "SendIndexRequest", at=(1796, 374), anchor="middle")
p.box(1602, 388, 256, 78, r=7, width=1.3)
p.icon("AmazonSimpleQueueService", 1610, 402, 44)
p.text(1664, 416, ["Amazon SQS", "index requests: 1 queue for", "both sources; IndexSource", "reads it"], size=11, weight="first-bold", gap=13)
p.chip(1602, 482, 256, 80, ["Skipped (Succeed)", "a running import or an active", "indexing job holds the lock;",
                            "no email"])
p.chip(1602, 576, 256, 236, ["ImportFailed (Fail), 1 email", "drain 960 s, then release:", "- ImportSafe?: a child returned unsafe",
                             "- cleanup deferred (CleanupDeferred)", "- Map Run failed or cleanup error", "release at once:",
                             "- AcquireSourceLock error", "- invalid result", "- every project or space unreadable",
                             "- send failed after 3 retries", "MarkLockDraining failed: no release;",
                             "the lock stays to expiry + 960 s"], fill="#FDECEA", stroke=RED)
p.text(1602, 846, ["1 unreadable project or space keeps", "its documents: partial = true"], size=12, color=MUTED, gap=15)

# Data flow.
p.arrow([(156, 360), (165, 360), (165, 244), (752, 244), (752, 371)], "data", "changes only, rate limited", at=(600, 244))
p.arrow([(156, 700), (165, 700), (165, 580), (752, 580), (752, 711)], "data")
p.arrow([(752, 523), (752, 540), (1285, 540), (1285, 321), (1308, 321)], "data", "documents, metadata files, state file",
        at=(1060, 540))
p.arrow([(1285, 450), (1308, 450)], "data")
p.arrow([(752, 863), (752, 880), (1292, 880), (1292, 373), (1308, 373)], "data", "documents, metadata files, state file",
        at=(1060, 880))
p.arrow([(1292, 466), (1308, 466)], "data")

# Source lock.
p.box(440, 915, 810, 80, stroke="#C925D1", width=2)
p.icon("AmazonDynamoDB", 452, 927)
p.text(520, 935, ["Amazon DynamoDB FreshnessTable, per source: Source lock lock#<source>",
                  "AcquireSourceLock takes it: owner import#<run>, expiry start + 45,000 s; the importer checks it before each state-file write",
                  "MarkLockDraining sets draining and drainUntil; ReleaseSourceLock deletes it; after RequestSent it stays for IndexSource"],
       size=13, weight="first-bold", gap=19)
p.arrow([(420, 902), (420, 955), (438, 955)], "control", ["acquire, drain,", "release"], at=(340, 940))

# Observability band.
p.box(190, 1010, 1680, 112, fill="#FFF4EC", stroke="#F0A05A", width=2)
p.text(210, 1048, "Observability", size=21, weight="bold")
p.text(210, 1074, ["Importer alarms and", "1 email per failed run"], size=14, color=MUTED, gap=18)
p.service("AmazonCloudWatch", 520, 1036, ["Amazon CloudWatch", "importers: Errors, Duration 840 s,",
                                          "HeldBack, StaleProject; ImportSource: timed", "out, aborted; ScheduleDlq"])
p.service("AmazonSimpleNotificationService", 1330, 1036, ["Amazon SNS OpsAlerts", "email to the Owner"])
p.arrow([(985, 1060), (1328, 1060)], "monitor", "alarm actions", at=(1150, 1065))
p.arrow([(1262, 805), (1276, 805), (1276, 1000), (1358, 1000), (1358, 1034)], "monitor", "NotifyImportFailed email",
        at=(1450, 995))
p.arrow([(230, 902), (230, 1000), (480, 1000), (480, 1064), (518, 1064)], "monitor", "logs, alarms", at=(390, 1005))

p.save("sync-import", "Import phase of the sync on AWS: per source, 1 ImportSource execution with 1 child per project "
       "or space writes changed documents to the S3 corpus, then sends 1 index request, skips, or fails with 1 email")
