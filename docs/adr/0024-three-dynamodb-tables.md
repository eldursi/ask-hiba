# ADR-0024 - Three DynamoDB tables

- **Status:** accepted; deployed to dev, where only the 3 tables exist; not deployed to production
- **Date:** 2026-12-03
- **Decision:** The application stores its data in 3 DynamoDB tables: SystemStateTable, ConversationTable and FeedbackTable.
- **Decided by:** owner

## Context

DynamoDB is the AWS key-value database. Our system keeps 3 kinds of data in it, and each kind has its own lifetime.

- Operational records: ingestion locks, per-source freshness, the content pause, the spend stop and the daily question counters. These use independent keys and need no secondary indexes.
- Conversations: the latest turns of each chat session, which expire after 24 hours of inactivity.
- Feedback: user feedback, which a stream turns into notifications and which expires after 30 days.

A fourth table would let us find a document by its identifier and show deterministic related links. Those features contribute only optional links, and the MVP has no demonstrated need for them. Their row ownership, checkpoint fields and repair operations also create document consistency work that the product does not need. Hybrid retrieval already supplies the evidence for generation, grounding and citations.

## Decision

The application uses 3 tables, and each keeps its resource identity.

**SystemStateTable** holds the operational records. It reuses the construct identity and the physical table of the freshness table. It has only a `pk` key, on-demand billing and a time-to-live (TTL) attribute. Point-in-time recovery (PITR) is on in production. Only counters receive TTL values. Ownership expiry is separate from physical deletion.

**ConversationTable** keeps the latest turns of a session. The session expires logically after 24 hours of inactivity. When `ttl` is expired, missing or invalid, a read returns no history, the Conversation module starts a new session and the next save uses the new session ID. Physical TTL deletion can occur later, and requests admitted before expiry can finish normally.

**FeedbackTable** keeps its stream, its notifications and a 30-day TTL. The writer receives only `PutItem` and stores no source IP. Query audit IP handling is unchanged. The feedback email has no daily cap.

An answered turn also stores the passages it cited: key, title, source URI, edit date and text, with no score. The caps are 5 passages per turn, the last 3 answered turns, 60,000 bytes for all sources and 300,000 bytes for the whole item. The 24-hour expiry counts from the latest turn, so an active conversation can keep a cited passage longer.

Ownership, freshness and question limits are separate application components. IAM restricts each action to its required keys. Freshness commits and conditional ownership release are atomic. The workflows hold 15 / 5 / 10 responsibilities.

Exact lookup and deterministic related links do not exist. The owner accepts the loss of aliases that exist only in stripped front matter. Existing identifier metadata stays available for evaluation drafting, and no alias processing replaces it. Document checkpoints, versions, pagination and S3 repair information stay durable.

A new deployment creates the 3 tables directly. No deployment holds a fourth table, and no compatibility code or data move exists.

We considered a fourth table for exact lookup. We did not choose it because it serves only optional links and adds consistency and repair work.

## Consequences

- Document consistency work is smaller: no row ownership, checkpoint fields or repair operations for exact lookup.
- Users cannot find a document through an alias that exists only in stripped front matter.
- Conversation and feedback keep their separate lifetimes.
- An active conversation can keep a cited passage longer than 24 hours.

We revisit this decision if exact lookup or related links show product value, or if a data kind needs a secondary index.

### Where it lives

| What | Where |
| --- | --- |
| SystemStateTable construct identity | `FreshnessTable` |
| SystemStateTable key and TTL attribute | `pk`; `ttl` |
| SystemStateTable key families | `lock#<source>`, `source#<source>`, `content-pause`, `spend-stop`, `count#<date>` |
| Conversation window setting | `conversationWindowTurns`, default 6 |
| Passage caps | `src/modules/conversation/turn-caps.ts` |
| Workflow responsibilities (15 / 5 / 10) | D-265 |
