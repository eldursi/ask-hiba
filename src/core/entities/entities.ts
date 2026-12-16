// Domain types (GLOSSARY.md). No AWS types here (AGENTS.md rule 3). The Knowledge Base owns
// chunking and ranking, so this models routing, evidence handling and answer policy, not
// retrieval internals.

export interface Question {
  readonly text: string;
  readonly sourceIp?: string; // for the audit record
  // The conversation this question continues. In mode `secret-header` the serving module has
  // already checked that the caller owns it; the Conversation decides whether it can continue it.
  readonly sessionId?: string;
}

// The conversation session a turn ended in. `id` goes back to the caller for the next turn.
// `restarted` is true when the Conversation could not continue the id the caller sent (malformed,
// expired or unknown), so this turn started a new session.
export interface Session {
  readonly id: string;
  readonly restarted: boolean;
}

// A retrieved passage backing an answer.
export interface Passage {
  readonly text: string;
  readonly sourceUri?: string;
  readonly title?: string;
  // Source last-modified as epoch seconds (the `modified_at` metadata), so a citation can say when
  // a fact is from. Absent when the source carried no date.
  readonly modifiedAt?: number;
  // The source's S3 object key (the URI itself for a non-S3 source) and the relevance score where
  // the API returns one (`Retrieve` and the hybrid retriever score every result).
  readonly key?: string;
  readonly score?: number;
}

// Internal pointer from an answer span into Evidence.passages. Resolved to a ResponseCitation
// before it leaves the system.
export interface Citation {
  readonly endIndex: number;
  readonly passageRef: number; // index into Evidence.passages
}

// A citation as returned to the caller: the resolved supporting passage, so "every citation
// references a real passage" can be checked at the API boundary.
export interface ResponseCitation {
  readonly snippet: string;
  readonly title?: string;
  readonly sourceUri?: string;
  readonly modifiedAt?: number; // epoch seconds; absent when the source carried no date
}

// Per-step record of answer generation (for example `no-evidence`), kept for diagnosis.
export interface Step {
  readonly step: number;
  readonly type: string;
  readonly detail?: string;
}

export interface Evidence {
  readonly passages: readonly Passage[];
  readonly citations: readonly Citation[];
  readonly steps?: readonly Step[];
  // True when the input-output guardrail blocked the question or the answer. The Answer policy
  // refuses it with its own user text. A masked answer is not a block.
  readonly guardrailBlocked?: boolean;
}

// One retrieved source as the audit record keeps it: its key, its score where the generation path
// has one, and whether the answer cited it.
export interface RetrievedSource {
  readonly key: string;
  readonly score?: number;
  readonly cited: boolean;
}

// What the retriever reports, for the audit record only. `vectorOnly`: the hybrid request
// ran vector-only because the full-text field was not ready.
export interface RetrievalInfo {
  readonly vectorOnly?: true;
}

// What answer generation hands the Answer policy. An empty `text` is refusal-eligible: the Answer
// policy refuses it before any grounding call.
export interface Draft {
  readonly text: string;
  readonly evidence: Evidence;
  readonly retrievedSources: readonly RetrievedSource[];
  readonly retrieval?: RetrievalInfo; // absent when no retriever ran (the fake)
}

export interface Answer {
  readonly text: string;
  readonly citations: readonly ResponseCitation[];
  readonly refused: boolean; // graceful refusal (AGENTS.md rule 5)
  // The Draft's steps (a guardrail intervention, session steps), then why it refused or a judge outage that let the
  // request continue unchecked. Audit record only, never the response.
  readonly steps?: readonly Step[];
}

