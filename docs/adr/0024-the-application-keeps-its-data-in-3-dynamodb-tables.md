# ADR-0024: The application keeps its data in 3 DynamoDB tables

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The application keeps its data in 3 DynamoDB tables, 1 for operational records, 1 for conversations and 1 for feedback.
- **Decided by:** Hiba Eldursi

## Context

In order to keep each kind of data for its own lifetime, we store it in DynamoDB, the AWS key-value database. It holds 3 kinds of data:

- Operational records: the sync lock, which names the one run that works on a source; the per-source freshness record; the Spend stop, the item that makes the system refuse every question when spend is too high; and the daily question counters. These use independent keys and need no secondary indexes.
- Conversations: the latest turns of each chat session, which expire after a period of inactivity.
- Feedback: user feedback, which a stream turns into notifications and which expires after a fixed time.

To see how long each kind is kept, read [Personal data and retention](../system/data-flow-inventory.md).

Hybrid retrieval, the search that combines keyword and vector matching, already supplies the evidence for generation, grounding and citations, so finding a document does not need a table of its own.

## Decision

The application uses 3 tables, 1 for each kind of data.

The operational table holds the operational records. It has a single key, on-demand billing and a time-to-live (TTL) attribute. Point-in-time recovery (PITR) is on in production. Only the daily question counters receive a TTL value. A sync lock counts as expired when its stored expiry time passes. Expiry does not delete the item, and a new run takes over an expired lock only when the run that held it has ended.

The conversation table keeps the latest turns of a session. The session expires logically after a period of inactivity. When the expiry attribute is expired, missing or invalid, a read returns no history, the Conversation module, the part of the query Lambda that keeps the chat history, starts a new session and the next save uses the new session ID. Physical TTL deletion can occur later, and requests admitted before expiry can finish normally.

The feedback table has a DynamoDB stream that starts the feedback notification, and an item expires through a TTL. The Lambda that writes feedback has permission only to add items, and it stores no source IP. The feedback notification email has no daily cap.

An answered turn also stores the passages it cited: key, title, source URI, edit date and text, with no score. The caps are 5 passages per turn, the last 3 answered turns, 60,000 bytes for all sources and 300,000 bytes for the whole item. The expiry counts from the latest turn, so an active conversation can keep a cited passage longer.

The sync lock, the per-source freshness record and the daily question counter are separate components, and IAM, the AWS permissions system, restricts each to the keys it needs. Saving a source's freshness and releasing the sync lock only when this run still holds it are each a single atomic write.

The system has no exact lookup and no deterministic related links, and aliases that exist only in stripped front matter are not searchable. The identifier metadata of each document stays available, so we can still use it when we write the evaluation questions.

We considered a fourth table that finds a document by its identifier and shows deterministic related links. We did not choose it because those features contribute only optional links, we have no evidence that users need them, and the table's row ownership, checkpoint fields and repair operations create document consistency work that the product does not need.

## Consequences

- Document consistency work is smaller: no row ownership, checkpoint fields or repair operations for exact lookup.
- Users cannot find a document through an alias that exists only in stripped front matter.
- Conversation and feedback keep their separate lifetimes.
- An active conversation can keep a cited passage longer than the session expiry.
- We revisit this decision if exact lookup or related links show product value, or if a data kind needs a secondary index.

## Where it lives

| What | Where |
| --- | --- |
| The 3 tables | SystemStateTable (operational), ConversationTable, FeedbackTable |
| Feedback writer permission | `PutItem` only |
| SystemStateTable construct identity | `FreshnessTable` |
| SystemStateTable key and TTL attribute | `pk`; `ttl` |
| SystemStateTable key families | `lock#<source>`, `source#<source>`, `spend-stop`, `count#<date>` |
| Conversation window setting | `conversationWindowTurns`, default set in `contracts/query-settings.ts` |
| Passage caps | `src/modules/conversation/turn-caps.ts` |

