# HIBA

HIBA is short for Home of Intelligent Business Answers. It answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on Amazon Bedrock in AWS `eu-west-1`.

An employee asks a question in Backstage, and HIBA answers with citations back to the source pages. When the imported pages cannot support an answer, HIBA refuses to answer. We import the pages that changed twice a day, and an organisation-wide daily cap and a monthly budget limit the cost.

## Start here

This section gives every new reader the same 4 pages to read first. Read them in this order; none of them needs AWS access.

1. **[System map](system/system-map.md).** Start with the system map, because it shows the parts of HIBA, where each part runs, what works today and what is still to prove.
2. **[Repo explorer](system/repo-explorer.html).** Then open the repo explorer, which plays a question, a sync and an alarm step by step and explains every file in the repository. Its Code path map tab shows the same paths as a picture that you can rotate, with the code behind each part.
3. **[Code tour](system/code-tour.md).** After that, follow 1 question through the code, from the chat to the answer. The tour ends with a worked example that follows a sample document and a sample question from start to end.
4. **[Glossary](glossary.md).** Keep the glossary open while you read, because every page uses its names, such as Spend stop and Last complete sync.

## Reading paths by role

After the 4 pages above, find your role in the table and read its pages in order.

| You are | Your reading path |
|---|---|
| **Employee** (asks questions) | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap for employees and the people who support them. |
| **Content owner** (writes the source pages) | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md)<br>2. [Requirements](system/functional-requirements.md) ([non&#8209;functional](system/non-functional-requirements.md))<br>3. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Current decisions](decision-log.md#current-decisions) |
| **Owner, when an alarm fires** | 1. [Runbook](RUNBOOK.md)<br>2. [Failure modes](system/failure-modes.md)<br>3. [System map](system/system-map.md) |
| **Developer** (changes the code) | 1. The 4 pages above, then the [domain model](domain-model.md)<br>2. [Rules for developers and agents (`AGENTS.md`)](agent-rules.md), then the `AGENTS.md` of the folder you change<br>3. [Architecture reference](system/architecture.md) and [diagrams](system/diagrams.md)<br>To run the code: `./scripts/toolchain-check.sh`, then `pnpm install --frozen-lockfile` and `pnpm run check` (the README "Developer setup" section lists them)<br>Also: [Writing style](writing-style.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md)<br>2. [Sources and tokens](sources-and-tokens.md)<br>3. [Checks before access opens](checks-before-access.md) and [Release checks](release-checks.md)<br>Then: [CI pipeline](ci-pipeline.md) |

The site menu and the search find every other page. For the current status, the risks and what is still to prove, read the [system map](system/system-map.md).
