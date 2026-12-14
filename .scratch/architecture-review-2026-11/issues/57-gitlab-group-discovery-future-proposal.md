# 57 — GitLab discovery by group with a `catalog-info.yaml` opt-in (future proposal)

Status: needs-info: owner (future proposal; owner 2026-11-18: "keep design 57 as a future proposal", not built in this release)
Blocked by: none
Plan row: owner question 2026-11-18 ("can I get all the repos in the organisation?")
Spec: ../spec.md (Corpus)

## Where this stands
Not built. Today the system indexes exactly the GitLab project paths in `gitlabProjects` and the
Confluence spaces in `confluenceSpaces`. Nothing in the handover depends on this ticket.

## The proposal
Name GitLab groups; a repository opts in with `rag.internal/rag-index: "true"` in the
`catalog-info.yaml` it already keeps for Backstage (owner decision 2026-11-18: annotation, not file
presence). Design: `../design-57-gitlab-group-discovery-v3.md` ("discovery adds, never removes on its own": a project
is withdrawn only on a positive signal; everything else is stale and a human removes it).
Codex reviews: `.claude/reports/codex-design-57-review-2026-11-18.md` (rounds 1 and 2).
Primary-source facts: `docs/archive/research/gitlab-discovery-api-2026-11-18.md` (deleted, in git history) (group access tokens need
a Premium plan on gitlab.com; `ref=HEAD`; Link-header pagination; 404 can mean no access).

## Before any build
- [ ] Codex round 3 on v3 returns no Blocker.
- [ ] A real GitLab group and token exist to prove it (the company account).
- [ ] Owner decides PyYAML (pinned with hashes) as a Lambda dependency.

## Comments
- 2026-11-18: filed as a future proposal; no code, setting or behaviour changed.
