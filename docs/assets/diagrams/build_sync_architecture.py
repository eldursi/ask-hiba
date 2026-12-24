"""Builds sync-architecture.svg: the AWS architecture of the document sync (ADR-0022).

Official AWS Architecture Icons (aws-icons@3.2.0, in aws-icons/) are inlined, so the SVG stands alone.
Every state name in a label must match the synthesized ImportSource and IndexSource definitions.
Run:
  python3 docs/assets/diagrams/build_sync_architecture.py
"""
from __future__ import annotations

import base64
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
ICONS = HERE / "aws-icons"
W, H = 1900, 1130
FONT = "'Amazon Ember', Arial, Helvetica, sans-serif"
INK, MUTED = "#16191F", "#414D5C"
DATA, CONTROL, MONITOR = "#1A73E8", "#232F3E", "#D45B07"
out: list[str] = []


def icon(name: str, x: float, y: float, size: float = 56) -> None:
    data = base64.b64encode((ICONS / f"{name}.svg").read_bytes()).decode()
    out.append(f'<image x="{x}" y="{y}" width="{size}" height="{size}" href="data:image/svg+xml;base64,{data}"/>')


def text(x, y, lines, size=15, weight="normal", anchor="start", color=INK, gap=None):
    gap = gap or size * 1.25
    for i, line in enumerate([lines] if isinstance(lines, str) else lines):
        w = "bold" if (weight == "first-bold" and i == 0) or weight == "bold" else "normal"
        out.append(f'<text x="{x}" y="{y + i * gap}" font-family="{FONT}" font-size="{size}" font-weight="{w}" '
                   f'text-anchor="{anchor}" fill="{color}">{escape(line)}</text>')


def box(x, y, w, h, fill="#FFFFFF", stroke="#8C9BAD", r=10, width=1.5, dash=None):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"{d}/>')


def panel(x, y, w, h, title, purpose, tint="#DCEBFF", border="#7AA7E0"):
    box(x, y, w, h, stroke=border, width=2)
    out.append(f'<path d="M{x} {y + 10} a10 10 0 0 1 10 -10 h{w - 20} a10 10 0 0 1 10 10 v34 h-{w} z" fill="{tint}"/>')
    text(x + 18, y + 30, title, size=21, weight="bold")
    text(x + 18, y + 70, purpose, size=15, color=MUTED)


def pill(x, y, w, lines, h=None):
    lines = [lines] if isinstance(lines, str) else lines
    h = h or 14 + 19 * len(lines)
    box(x, y, w, h, fill="#EEF5FF", stroke="#9DBCE6", r=h / 2 if len(lines) == 1 else 12)
    cx, cy = x + 22, y + h / 2
    out.append(f'<circle cx="{cx}" cy="{cy}" r="9" fill="none" stroke="{CONTROL}" stroke-width="1.6"/>'
               f'<path d="M{cx - 4} {cy} l3 3 l5 -6" fill="none" stroke="{CONTROL}" stroke-width="1.8"/>')
    text(x + 40, y + 21 + (h - 14 - 19 * len(lines)) / 2, lines, size=14, weight="bold" if len(lines) == 1 else "normal", gap=19)


STYLES = {"data": (DATA, "", 2.6), "control": (CONTROL, ' stroke-dasharray="7 5"', 2), "monitor": (MONITOR, ' stroke-dasharray="2 5" stroke-linecap="round"', 2.4)}


def arrow(points, kind, label=None, at=None, anchor="middle"):
    color, dash, width = STYLES[kind]
    d = "M" + " L".join(f"{x} {y}" for x, y in points)
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{width}"{dash} marker-end="url(#head-{kind})"/>')
    if label:
        lx, ly = at
        lines = [label] if isinstance(label, str) else label
        width_px = max(len(s) for s in lines) * 7.1 + 14
        x0 = lx - width_px / 2 if anchor == "middle" else lx - 7
        box(x0, ly - 15, width_px, 19 * len(lines) + 6, fill="#FFFFFF", stroke=color, r=8, width=1)
        text(lx, ly, lines, size=13, anchor=anchor, color=color, gap=19)


def service(name, x, y, lines, size=56, where="right"):
    icon(name, x, y, size)
    if where == "right":
        text(x + size + 12, y + size / 2 - (len(lines) - 1) * 9 + 5, lines, size=15, weight="first-bold", gap=18)
    else:
        text(x + size / 2, y + size + 20, lines, size=15, weight="first-bold", anchor="middle", gap=18)


EXEC = "#E7157B"  # execution boundary (Step Functions colour)


def chip(x, y, w, h, lines, size=12):
    box(x, y, w, h, fill="#FFFFFF", stroke=CONTROL, r=7, width=1.3)
    text(x + 9, y + 16, lines, size=size, weight="first-bold", gap=size + 3)


def execution(x, y, w, h, title, sub):
    box(x, y, w, h, fill="#FFFFFF", stroke=EXEC, r=10, width=2, dash="8 5")
    icon("AWSStepFunctions", x + 8, y + 8, 30)
    text(x + 46, y + 22, title, size=14, weight="bold")
    text(x + 46, y + 39, sub, size=12, color=MUTED)


# Canvas, markers, title and legend.
out.append(f'<rect width="{W}" height="{H}" fill="#FFFFFF"/>')
out.append("<defs>" + "".join(
    f'<marker id="head-{k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
    f'<path d="M0 0 L10 5 L0 10 z" fill="{c}"/></marker>' for k, (c, _, _) in STYLES.items()) + "</defs>")
icon("AWSCloudlogo", 24, 18, 60)
out.append(f'<line x1="98" y1="22" x2="98" y2="80" stroke="{INK}" stroke-width="2"/>')
text(116, 50, "Queue-Driven Document Sync for Amazon Bedrock Knowledge Base", size=31, weight="bold")
text(116, 76, "Independent import and index executions per source; 1 shared queue; 1 Knowledge Base with 2 S3 data sources", size=16, color=MUTED)
text(116, 97, "State names as in the synthesized ImportSource and IndexSource definitions (ADR-0022). Schedules stay disabled until syncSchedulesEnabled is true.", size=13, color=MUTED, weight="bold")
for i, (kind, label) in enumerate((("data", "Data flow"), ("control", "Control flow"), ("monitor", "Monitoring"))):
    y = 22 + i * 22
    color, dash, width = STYLES[kind]
    out.append(f'<line x1="1650" y1="{y}" x2="1700" y2="{y}" stroke="{color}" stroke-width="{width}"{dash} marker-end="url(#head-{kind})"/>')
    text(1712, y + 5, label, size=14, color=color, weight="bold")
box(1650, 80, 50, 16, fill="#FFFFFF", stroke=EXEC, r=4, width=2, dash="6 4")
text(1712, 93, "1 execution", size=14, color=EXEC, weight="bold")

# Source systems outside AWS.
text(85, 300, ["Source", "systems"], size=14, weight="bold", anchor="middle", color=MUTED)
for y, name, unit in ((330, "GitLab", "configured projects"), (680, "Confluence", "configured spaces")):
    box(20, y, 130, 56, stroke="#8C9BAD")
    text(85, y + 26, name, size=16, weight="bold", anchor="middle")
    text(85, y + 44, unit, size=12, anchor="middle", color=MUTED)

# AWS Cloud frame.
box(170, 112, 1712, 1000, stroke=CONTROL, r=6, width=1.8)
icon("AWSCloudlogo", 170, 112, 40)
text(220, 138, "AWS Cloud (account, eu-west-1)", size=17, weight="bold")

# Phase 1: 1 independent ImportSource execution per source (same definition).
panel(190, 158, 690, 700, "Phase 1 - Import configured content", "1 ImportSource execution per source, from 1 reusable definition. No shared barrier.")
for y, src, unit in ((250, "gitlab", "project"), (575, "confluence", "space")):
    name = "GitLab" if src == "gitlab" else "Confluence"
    icon("AmazonEventBridgeScheduler", 215, y + 30, 48)
    text(239, y + 98, ["Schedule", src, "03:00, 12:00", "UTC; failed", "start: DLQ", "disabled until", "turned on"], size=12, weight="first-bold", anchor="middle", gap=15)
    execution(300, y, 570, 270, "ImportSource execution", f"source = {src}; same definition")
    chip(306, y + 58, 130, 62, ["AcquireSourceLock", "IndexSourceAcceptFn", "takes the lock", "or Skipped"], size=11)
    box(441, y + 58, 221, 190, fill="#FFF7FB", stroke=EXEC, r=8, width=1.4)
    text(451, y + 76, "ImportProjectsOrSpaces", size=13, weight="bold")
    text(451, y + 93, [f"Distributed Map, 1 child per {unit}", "concurrency setting, 1 to 40"], size=12, color=MUTED, gap=15)
    for k in range(3):
        box(456 + 6 * k, y + 122 + 6 * k, 130, 44, fill="#FFFFFF", stroke=EXEC, r=6, width=1.1)
    text(474, y + 150, f"child: 1 {unit}", size=12, weight="bold")
    text(474, y + 165, "CallImporter loop", size=11, color=MUTED)
    icon("AWSLambda", 606, y + 116, 40)
    text(626, y + 172, [name, "importer", "Lambda"], size=11, weight="first-bold", anchor="middle", gap=13)
    text(451, y + 202, ["each CallImporter call resumes", "from the state file; repeats on", "more or retry; ends complete,", "failed or unsafe"], size=11, color=MUTED, gap=13)
    chip(672, y + 58, 190, 50, ["CleanupRemovedContent", "Lambda; repeats on more;", "deletes documents and state"], size=11)
    chip(672, y + 120, 190, 40, ["CheckCleanupAndResults", "choose the ending"])
    chip(672, y + 170, 190, 38, ["SendIndexRequest", "to SQS; lock stays held"])
    text(674, y + 221, ["drain 960 s, then release:", "unsafe child, CleanupDeferred,", "Map Run failed, cleanup error"], size=11, color=MUTED, gap=12)
    arrow([(436, y + 78), (439, y + 78)], "control")
    arrow([(662, y + 78), (670, y + 78)], "control")
    arrow([(767, y + 108), (767, y + 118)], "control")
    arrow([(767, y + 160), (767, y + 168)], "control")
    arrow([(263, y + 54), (298, y + 54)], "control")
pill(640, 527, 236, "No cross-source barrier")

# Shared storage.
panel(900, 158, 220, 700, "Shared storage", ["1 corpus bucket and", "2 source tokens"])
icon("AmazonSimpleStorageServiceBucketWithObjects", 910, 250, 36)
text(952, 265, ["Amazon S3 corpus", "bucket, versioned"], size=13, weight="first-bold", gap=15)
for y, prefix, note in ((292, "gitlab/", "documents + metadata"), (700, "confluence/", "documents + metadata")):
    box(910, y, 200, 42, fill="#FFFFFF", stroke="#7AA116", r=6, width=1.4)
    text(920, y + 18, prefix, size=13, weight="bold")
    text(920, y + 34, note, size=11, color=MUTED)
box(910, 345, 200, 66, fill="#FFFFFF", stroke="#DD344C", r=6, width=1.4)
icon("AWSSecretsManager", 916, 355, 30)
text(954, 366, ["AWS Secrets Manager", "GitlabToken,", "ConfluenceToken"], size=11, weight="first-bold", gap=14)
text(912, 426, "read by the importers", size=11, color=MUTED)
box(910, 470, 200, 92, fill="#FFFFFF", stroke="#7AA116", r=6, width=1.4)
text(920, 488, ["ingestion-state/<source>/", "<scope>.json: 1 state file", "per project or space;", "not indexed"], size=11, weight="first-bold", gap=15)
text(912, 790, ["Only gitlab/ and confluence/", "are indexed"], size=11, color=MUTED, gap=14)

# Phase 2: 1 shared queue; 1 IndexSource run per index request.
panel(1140, 158, 420, 700, "Phase 2 - Indexing", "1 shared queue; 1 IndexSource run per index request.")
text(1189, 372, ["SQS DLQ", "after 5 receives"], size=11, weight="first-bold", anchor="middle", gap=13)
icon("AmazonSimpleQueueServiceQueue", 1171, 395, 36)
icon("AmazonSimpleQueueService", 1165, 470, 48)
text(1189, 538, ["Amazon SQS", "index requests"], size=12, weight="first-bold", anchor="middle", gap=15)
icon("AWSLambda", 1165, 590, 48)
text(1189, 656, ["Consumer", "Lambda; event", "source mapping,", "batch 1"], size=11, weight="first-bold", anchor="middle", gap=13)
arrow([(1189, 468), (1189, 433)], "control")
arrow([(1189, 566), (1189, 588)], "control")
for y, src in ((250, "gitlab"), (575, "confluence")):
    execution(1280, y, 270, 275, "IndexSource execution", f"run {src}-<import id>")
    chip(1290, y + 58, 250, 38, ["AcceptIndexRequest", "IndexSourceAcceptFn: lock to index#"])
    chip(1290, y + 104, 250, 52, ["StartIngestionJob,", "SaveJobIdOnLock; busy: native retry", "10 x, to 30 min; then WaitJob, GetJob"])
    chip(1290, y + 162, 250, 52, ["FinaliseResult (Lambda)", "commit Last complete sync and", "release lock in 1 transaction"])
    text(1292, y + 228, ["commits only after a clean job and a", "complete import; else releases or keeps the lock"], size=11, color=MUTED, gap=13)
    text(1292, y + 254, ["failure: 1 email; an uncertain start", "keeps the lock until the next import"], size=11, color=MONITOR, gap=13)
arrow([(1213, 614), (1262, 614), (1262, 385), (1278, 385)], "control")
arrow([(1262, 614), (1262, 710), (1278, 710)], "control")
text(1236, 605, "Start", size=11, color=CONTROL, anchor="middle", weight="bold")

# Phase 3: Bedrock.
panel(1580, 158, 280, 700, "Indexing into Bedrock", "Reads 2 prefixes of the bucket.", tint="#E3F4D7", border="#7AA116")
box(1592, 240, 256, 605, stroke="#7AA116", width=2, r=10)
icon("AmazonBedrock", 1600, 250, 48)
text(1658, 268, ["Amazon Bedrock", "Knowledge Base", "ask-hiba-docs"], size=14, weight="first-bold", gap=16)
text(1602, 323, ["1 active ingestion job across the", "Knowledge Base; 2 independent", "S3 data sources"], size=11, color=INK, gap=13, weight="bold")
for y, prefix in ((360, "gitlab/"), (700, "confluence/")):
    box(1600, y, 240, 56, stroke="#7AA116", r=8)
    icon("AmazonSimpleStorageServiceBucketWithObjects", 1608, y + 10, 36)
    text(1652, y + 23, ["S3 data source", prefix], size=14, weight="bold", gap=17)
box(1600, 446, 240, 78, stroke="#7AA116", r=8)
icon("AmazonBedrock", 1608, 456, 36)
text(1652, 470, ["Embedding model", "Titan Text Embeddings V2", "(embeddingModelArn)"], size=12, weight="first-bold", gap=15)
service("AmazonSimpleStorageServiceS3Vectors", 1600, 580, ["Amazon S3 Vectors", "vector index"], size=48)

# Freshness table.
box(560, 864, 722, 100, stroke="#C925D1", width=2)
icon("AmazonDynamoDB", 572, 884)
text(640, 892, ["Amazon DynamoDB FreshnessTable, per source: lock#<source> and source#<source>",
                "Source lock: AcquireSourceLock takes; AcceptIndexRequest moves; FinaliseResult commits or releases",
                "The importers and the cleanup Lambda read the lock (GetItem) before they write",
                "Last complete sync and partial status: written with the release in 1 transaction"], size=13, weight="first-bold", gap=19)

# The acceptance Lambda: 1 function behind AcquireSourceLock and AcceptIndexRequest.
box(1580, 868, 282, 96, stroke="#ED7100", r=8, width=1.6)
icon("AWSLambda", 1590, 880, 40)
text(1640, 886, ["IndexSourceAcceptFn", "serves AcquireSourceLock and", "AcceptIndexRequest; reads ImportSource", "and IndexSource executions and", "Bedrock ingestion jobs to", "recover a lock"],
     size=11, weight="first-bold", gap=14)

# Observability band.
box(190, 972, 1670, 120, fill="#FFF4EC", stroke="#F0A05A", width=2)
text(210, 1014, "Observability", size=21, weight="bold")
text(210, 1040, ["Failure emails, DLQs, timeouts and", "a silent Last complete sync metric"], size=14, color=MUTED, gap=18)
service("AmazonCloudWatch", 560, 1002, ["Amazon CloudWatch", "logs; timeout, abort, queue and DLQ", "alarms; freshness per source;", "KbIngestionFailure (KB log delivery)"])
service("AmazonSimpleNotificationService", 1180, 1002, ["Amazon SNS", "ops alerts to email"])

# Data flow.
arrow([(150, 350), (160, 350), (160, 240), (626, 240), (626, 364)], "data")
arrow([(150, 700), (160, 700), (160, 562), (626, 562), (626, 689)], "data")
for y, prefix_y in ((250, 313), (575, 721)):
    arrow([(626, y + 248), (626, y + 262), (885, y + 262), (885, prefix_y), (908, prefix_y)], "data", "documents, metadata, state file", at=(780, y + 262))
arrow([(885, 500), (908, 500)], "data")
arrow([(885, 721), (885, 545), (908, 545)], "data")
arrow([(1110, 313), (1125, 313), (1125, 243), (1575, 243), (1575, 400), (1598, 400)], "data")
arrow([(1110, 721), (1125, 721), (1125, 855), (1575, 855), (1575, 742), (1598, 742)], "data")
arrow([(1624, 416), (1624, 444)], "data")
arrow([(1624, 524), (1624, 578)], "data", "embeddings", at=(1680, 556), anchor="start")
arrow([(1828, 700), (1828, 526)], "data")

# Control flow between parts.
arrow([(860, 438), (1132, 438), (1132, 494), (1163, 494)], "control")
arrow([(860, 763), (1136, 763), (1136, 510), (1163, 510)], "control")
arrow([(1540, 380), (1598, 380)], "control")
arrow([(1540, 712), (1598, 712)], "control")
arrow([(500, 858), (500, 912), (558, 912)], "control", ["acquire, mark draining,", "release; importers and", "cleanup read it"], at=(420, 884))
arrow([(1420, 858), (1420, 912), (1284, 912)], "control", ["move, record job,", "commit or release"], at=(1352, 898))

# Monitoring.
arrow([(300, 858), (300, 963), (480, 963), (480, 1040), (558, 1040)], "monitor", "logs, alarms", at=(390, 968))
arrow([(1490, 858), (1490, 985), (588, 985), (588, 1000)], "monitor", "LastCompleteSyncUpdated metric, alarms", at=(1000, 990))
arrow([(905, 1030), (1178, 1030)], "monitor", "alarm actions", at=(1040, 1035))
arrow([(1555, 858), (1555, 1076), (1208, 1076), (1208, 1062)], "monitor", "failure emails from both machines", at=(1400, 1081))

svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
       f'aria-label="AWS architecture of the queue-driven document sync">' + "".join(out) + "</svg>")
(HERE / "sync-architecture.svg").write_text(svg, encoding="utf-8")
print(f"wrote {HERE / 'sync-architecture.svg'} ({len(svg) // 1024} KB)")
