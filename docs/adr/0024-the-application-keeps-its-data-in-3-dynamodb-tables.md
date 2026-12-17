# ADR-0024: The application keeps its data in 3 DynamoDB tables

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The application keeps its data in 3 DynamoDB tables, 1 for operational records, 1 for conversations and 1 for feedback.
- **Decided by:** Hiba Eldursi

## Context

DynamoDB is the AWS key-value database, and our system keeps 3 kinds of data in it, each with its own lifetime:

- Operational records: ingestion locks, per-source freshness, the Spend stop and the daily question counters. These use independent keys and need no secondary indexes.
- Conversations: the latest turns of each chat session, which expire after a period of inactivity.
- Feedback: user feedback, which a stream turns into notifications and which expires after a fixed time.

To see how long each kind is kept, read [Personal data and retention](../system/data-flow-inventory.md).

## Decision

The application uses 3 tables, 1 for each kind of data.

The operational table holds the operational records. It has a single key, on-demand billing and a time-to-live (TTL) attribute. Point-in-time recovery (PITR) is on in production. Only counters receive TTL values, and ownership expiry is separate from physical deletion.

The conversation table keeps the latest turns of a session. The session expires logically after a period of inactivity. When the expiry attribute is expired, missing or invalid, a read returns no history, the Conversation module starts a new session and the next save uses the new session ID. Physical TTL deletion can occur later, and requests admitted before expiry can finish normally.

The feedback table keeps its stream, its notifications and a TTL. Its writer can only add items, and it stores no source IP. The feedback email has no daily cap.

An answered turn also stores the passages it cited: key, title, source URI, edit date and text, with no score. The caps are 5 passages per turn, the last 3 answered turns, 60,000 bytes for all sources and 300,000 bytes for the whole item. The expiry counts from the latest turn, so an active conversation can keep a cited passage longer.

Ownership, freshness and question limits are separate application components, and IAM restricts each action to its required keys. Freshness commits and conditional ownership release are atomic.

The system has no exact lookup and no deterministic related links, and aliases that exist only in stripped front matter are not searchable. Identifier metadata stays available for Evaluation drafting.

We considered a fourth table that finds a document by its identifier and shows deterministic related links. We did not choose it because hybrid retrieval already supplies the evidence for generation, grounding and citations, so finding a document does not need a table of its own. Those features contribute only optional links, the MVP has no demonstrated need for them, and the table's row ownership, checkpoint fields and repair operations create document consistency work that the product does not need.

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
| Conversation window setting | `conversationWindowTurns`, default 6 |
| Passage caps | `src/modules/conversation/turn-caps.ts` |

