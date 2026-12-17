# ADR-0010: The corpus holds only content that every employee can read

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The corpus holds only GitLab projects and Confluence spaces that every employee can read and that are configured for import, and the system has no document-level access control.
- **Decided by:** Hiba Eldursi

## Context

We answer questions from a corpus of GitLab Markdown and Confluence pages, and everyone with access to Backstage, the company's documentation website that hosts the chat, can read what is indexed.

Source systems restrict content. A Confluence space or a GitLab project can be readable by a single team. If such content enters the corpus, any employee can read it through an answer, because retrieval does not know who asks. Access control per document would need identity-aware retrieval, which means copying source permissions, filtering documents by user and splitting retrieval by team. We do not have these.

In order to bring pages into the corpus, we run the importer, the code that copies pages from a source into the corpus. It reads every page that the source's service account, the account it signs in with, can read in the configured projects and spaces. The service account therefore bounds what enters the corpus.

## Decision

Every indexed document must be readable by all employees, on purpose. A restricted Confluence space or GitLab project has 2 options:

- Its owner makes it readable by all employees at the source, before we import it.
- We leave it out of the import.

The corpus holds the employee-readable GitLab projects and Confluence spaces that are configured for import. No written approval per project or space is needed. A project or space stays indexed for as long as it is configured for import.

The service account of each source has the read rights of an ordinary employee, and no more. This rule is the only control on what enters the corpus.

We do not copy source permissions, we do not filter documents by user and we do not split retrieval by team. Jira is out of scope.

In order to show that the corpus rule does not depend on network protection, we compare the 2 protection modes of the API. When it runs without protection, anyone who learns the URL can read the corpus. The shared-secret mode, in which the API accepts only requests that carry a shared secret header, keeps out callers who know only the URL. It is one secret for everyone, so it gives no access per user. The corpus rule therefore applies in both modes.

We considered a code check of the GitLab project visibility. We did not build it because every project in the company GitLab is private, so a check on private projects would warn for every project on every run. The list of configured projects and the read rights of the access token that the importer uses decide what is imported. When that token cannot read a configured project, the stale-project alarm of that source (`GitLabImportStaleProjectAlarm` or `ConfluenceImportStaleProjectAlarm`), which fires when a project or space cannot be listed, already fires.

## Consequences

- A move to restricted content needs a new ADR and identity-aware retrieval.
- Corpus authors can steer answers. A person who can edit an indexed page can plant text on it, such as instructions or a phishing link. The system repeats that text with a citation, and the grounding check, the contextual grounding check of Bedrock Guardrails, passes it, because grounding checks faithfulness to the corpus and not truth. The controls are the service-account rule, the edit controls of each source and the input-output guardrail, the Bedrock check on the question and the answer. Anyone who can edit an indexed page can influence answers, and the system cannot detect it.
- Correctness of the corpus depends on the service-account rights, which no code checks.
- We revisit this decision if we want restricted content in the corpus.

## Where it lives

| What | Where |
| --- | --- |
| Configured GitLab projects and Confluence spaces | `gitlabProjects`, `confluenceSpaces` |
| No source recertification: a project or space stays indexed while it is configured for import | `docs/system/data-flow-inventory.md` |
| API without protection (anyone with the URL can read the corpus) | `apiProtection` mode `none`, [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Shared-secret mode | `apiProtection` mode `secret-header`, [ADR-0020](0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) |
| Input-output guardrail | [ADR-0008](0008-every-answer-passes-1-grounding-check-and-a-refusal-is-a-normal-reply.md) |
| GitLab project `visibility` check, not built | [D-157](../decision-log.md#d-157) |
