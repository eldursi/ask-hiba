# HIBA

HIBA is short for Home of Intelligent Business Answers.

This site documents an internal question-answering system over the GitLab Markdown and Confluence pages configured for import. It runs on Amazon Bedrock in AWS `eu-west-1`.

An employee asks a question in Backstage. The system answers with citations back to the source pages, or refuses when the indexed pages cannot support an answer. A twice-daily sync imports the pages that changed, and 1 org-wide daily cap and a monthly budget limit the cost.

## Who are you?

Choose the row that matches your work and read its pages in order. A new reader follows 1 path: the repo explorer, the system map, the code tour, the domain model, then the glossary as the reference for names.

| You are | Your reading path |
|---|---|
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md)<br>2. [Requirements](system/functional-requirements.md) ([non&#8209;functional](system/non-functional-requirements.md))<br>3. [User journeys](system/journeys.md)<br>4. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Decision log](decision-log.md) |
| **New team member** | 1. [Repo explorer](system/repo-explorer.html): the flows step by step and every file, in 1 interactive page<br>2. [System map](system/system-map.md) and [Repository map](system/repo-map.html)<br>3. [Code tour](system/code-tour.md): 1 question through the code, and a worked example with a sample document and a sample question<br>4. [Domain model](04_domain_model.md)<br>5. [Glossary](glossary.md), the reference for names<br>Then: [User journeys](system/journeys.md), [The system on AWS](system/diagrams.md#the-system-on-aws), [System diagrams](system/diagrams.md) |
| **Developer** (changes the code) | First read the New team member row. Then:<br>1. [Architecture reference](system/architecture.md)<br>To run the code: start with `./scripts/toolchain-check.sh`, then `pnpm install --frozen-lockfile` and `pnpm run check` (the README "Developer setup" section lists them)<br>Then: [Builder rules (`AGENTS.md`)](agent-rules.md), [Repo explorer](system/repo-explorer.html), [Writing style](writing-style.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md)<br>2. [Sources and tokens](13_connecting_data_sources.md)<br>Then: [CI pipeline](ci-pipeline.md) |
| **Owner, when an alarm fires** | 1. [Runbook](RUNBOOK.md)<br>2. [Failure modes](system/failure-modes.md)<br>3. [System map](system/system-map.md) |
| **Content owner** (writes the source pages) | 1. [Content owner journey](system/journey-content-owner.md)<br>2. [Connect data sources](13_connecting_data_sources.md) |

Need a page that is not in a path? Use the site menu or search. The [system map](system/system-map.md) holds the current status, the risks and what is still to prove.

## Overview pages

- [Repo explorer](system/repo-explorer.html): 1 question, 1 sync and 1 alarm played step by step, and every folder and file explained. Open it in a browser.
- [System map](system/system-map.md): the current state, the main paths and the open risks.
- [Repository map](system/repo-map.html): the question, sync, operations and feedback paths as a rotatable map with code citations. Open it in a browser.
- [User journeys](system/journeys.md): what each person does and sees.
- [System diagrams](system/diagrams.md): the AWS picture and the flows.
- [Architecture reference](system/architecture.md): the full design, by file and symbol.
- [Code tour](system/code-tour.md): 1 question followed through the code.
- [Current decisions](decision-log.md#current-decisions): the rules in force, with the reason for each.
