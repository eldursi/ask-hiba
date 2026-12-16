# HIBA

HIBA is short for Home of Intelligent Business Answers.

This site documents an internal question-answering system over the GitLab Markdown and Confluence pages configured for import. It runs on Amazon Bedrock in AWS `eu-west-1`.

An employee asks a question in Backstage. The system answers with citations back to the source pages, or refuses when the indexed pages cannot support an answer. A twice-daily sync imports the pages that changed, and 1 org-wide daily cap and a monthly budget limit the cost.

## Reading paths by role

Find your role and read its pages in order. Every new reader starts with the same 4 pages, which the README "Start here" list also gives: the [system map](system/system-map.md), the [repo explorer](system/repo-explorer.html), the [code tour](system/code-tour.md) and the [glossary](glossary.md). The system map and the repo explorer are 2 views of the same system: the map is written text with the status, and the explorer plays each flow step by step and explains every file. The explorer's [Code path map tab](system/repo-explorer.html#code-path-map) is a rotatable picture of the same paths with code excerpts.

| You are | Your reading path |
|---|---|
| **Employee** (asks questions) | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap for employees and the people who support them. |
| **Content owner** (writes the source pages) | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md)<br>2. [Requirements](system/functional-requirements.md) ([non&#8209;functional](system/non-functional-requirements.md))<br>3. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Current decisions](decision-log.md#current-decisions) |
| **Owner, when an alarm fires** | 1. [Runbook](RUNBOOK.md)<br>2. [Failure modes](system/failure-modes.md)<br>3. [System map](system/system-map.md) |
| **Developer** (changes the code) | 1. The 4 pages above, then the [domain model](domain-model.md)<br>2. [Rules for developers and agents (`AGENTS.md`)](agent-rules.md), then the `AGENTS.md` of the folder you change<br>3. [Architecture reference](system/architecture.md) and [diagrams](system/diagrams.md)<br>To run the code: `./scripts/toolchain-check.sh`, then `pnpm install --frozen-lockfile` and `pnpm run check` (the README "Developer setup" section lists them)<br>Also: [Writing style](writing-style.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md)<br>2. [Sources and tokens](sources-and-tokens.md)<br>3. [Checks before access opens](checks-before-access.md) and [Release checks](release-checks.md)<br>Then: [CI pipeline](ci-pipeline.md) |

Need a page that is not in a path? Use the site menu or search. The [system map](system/system-map.md) holds the current status, the risks and what is still to prove.
