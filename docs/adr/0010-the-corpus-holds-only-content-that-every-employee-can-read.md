# ADR-0010 - The corpus holds only content that every employee can read

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The corpus holds only GitLab projects and Confluence spaces that every employee can read and that are configured for import, and the system has no document-level access control.
- **Decided by:** owner

## Context

We answer questions from a corpus of GitLab Markdown and Confluence pages, and everyone with access to Backstage, the company's documentation website that hosts the chat, can read what is indexed.

Source systems restrict content. A Confluence space or a GitLab project can be readable by a single team. If such content enters the corpus, any employee can read it through an answer, because retrieval does not know who asks. Access control per document would need identity-aware retrieval, which means copying source permissions, filtering documents by user and splitting retrieval by team. We do not have these.

An importer reads every page that its service account can read in the configured scope. The service account therefore bounds what enters the corpus.

## Decision

Every indexed document must be readable by all employees, on purpose. A restricted Confluence space or GitLab project goes 1 of 2 ways:

1. its owner makes it readable by all employees at the source, before ingestion; or
2. we leave it out of ingestion.

The corpus holds the employee-readable GitLab projects and Confluence spaces that are configured for import. No written approval per project or space is needed.

The service account of each source has the read rights of an ordinary employee, and no more. This rule is the only control on what enters the corpus.

We do not copy source permissions, we do not filter documents by user and we do not split retrieval by team. Jira is out of scope.

This rule is about the corpus, not the network. When the API runs without protection, anyone who learns the URL can read the corpus. The shared-secret mode keeps out callers who know only the URL, but it is a shared secret and not access per user. The corpus rule therefore applies in both modes.

We considered a code check of the GitLab project visibility. We did not build it because every project in the company GitLab is private, so a check on private projects would warn for every project on every run. The list of configured projects and the read rights of the token decide what is imported, and a project the token cannot read already raises the stale-project alarm.

## Consequences

- A move to restricted content needs a new ADR and identity-aware retrieval.
- Corpus authors can steer answers. A person who can edit an indexed page can plant text on it, such as instructions or a phishing link. The system repeats that text with a citation, and the grounding check passes it, because grounding checks faithfulness to the corpus and not truth. The controls are the service-account rule, the edit controls of each source and the input-output guardrail. Anyone who can edit an indexed page can influence answers, and the system cannot detect it.
- Correctness of the corpus depends on the service-account rights, which no code checks.
- We revisit this decision if the owner wants restricted content in the corpus.

## Where it lives

| What | Where |
| --- | --- |
| Configured GitLab projects and Confluence spaces | `gitlabProjects`, `confluenceSpaces` |
| No source recertification: a project or space stays indexed while it is configured for import | `docs/system/data-flow-inventory.md` |
| API without protection (anyone with the URL can read the corpus) | `apiProtection` mode `none`, [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Shared-secret mode | `apiProtection` mode `secret-header`, [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Input-output guardrail | [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| GitLab project `visibility` check, not built | [D-157](../decision-log.md#d-157) |

## Related pages

- [ADR index](index.md): every ADR by theme, and the entry point to the decisions.
- [Sources and tokens](../sources-and-tokens.md): how we choose the projects and spaces to import.
- [Personal data and retention](../system/data-flow-inventory.md): who can read what the corpus holds.
