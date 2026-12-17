---
title: Meridian Engineering Handbook
date: 2024-07-10
---

# Meridian Engineering Handbook

A fictional internal knowledge base used as a sample corpus for HIBA: realistic,
employee-readable docs (the kind GitLab/Confluence would hold) for ingestion tests, the Evaluation set,
and seeding a Knowledge Base data source in dev. All content here is invented.

The seed is a CDK bucket deployment (`SeedCorpus` in `infra/ingestion-stack.ts`), not the importer. It copies these files into the Corpus bucket
under the GitLab prefix, in a dev account that has no GitLab project configured. This file is itself a page of the corpus: it has front matter
and a metadata file like every other page, and the seed copies it with the rest.

## How this maps to the system
- Files use the GitLab-ingestion front-matter contract: a leading `---` fence with `title:` and
  optional `identifiers:` (a comma list of `kind:value`; the kinds are `jira-key`, `feature-flag`, `route` and `service-repo`). The importer copies these into the metadata file. Each file also
  declares a `date:`. Each page has a committed `.metadata.json` metadata file next to it; set its
  `modified_at` to the Unix time in seconds of the page `date:` (00:00 UTC) when you edit a page.
- Each identifier is declared by exactly 1 doc. The identifiers feed Evaluation set drafting; there is
  no exact lookup.

## Contents
- `runbooks/` - operational procedures (deploy/rollback, incident response).
- `services/` - the service catalogue (checkout, auth, ledger).
- `architecture/` - how the pieces fit together.
- `security/` - data classification and handling.
- `engineering/` - onboarding and the feature-flag register.
