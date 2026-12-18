---
hide:
  - navigation
---

# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

Employees ask questions in the chat inside Backstage, the company's documentation website, and each reply is either an answer with cited sources or a [Refusal](glossary.md).

In order to keep the index in line with the pages, we import the pages that changed twice a day. In order to limit cost, we set an organisation-wide daily question limit and a monthly budget.

## Start here

Every reader starts with 2 pages, and neither needs AWS access. The [System map](system/system-map.md) explains the parts of HIBA, where each part runs and who can call the API, and the [Glossary](glossary.md) gives the meaning of each term, such as the Spend stop and the Last complete sync. Keep the glossary open while you read the other pages.

## Reading paths by role

After Start here, find your role in the table and read its pages in the order given.

<div class="hiba-role-cards" markdown>

| You are | Your reading path |
|---|---|
| Employee, who asks questions | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap, and [Chat messages](system/chat-messages.md) lists every message the chat shows. |
| Content owner, who writes the source pages | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| Owner, who decides scope, cost and risk | 1. [Status, risks and owner actions](system/status-and-risks.md)<br>2. [Requirements](system/requirements.md)<br>3. [Cost](system/cost.md) |
| Owner, when an alarm fires | 1. [Alarms](RUNBOOK.md)<br>2. [Operations](operations.md)<br>3. [Failure modes](system/failure-modes.md) |
| Developer, who changes the code | 1. [Developer getting started](developer-getting-started.md)<br>2. [Code tour](system/code-tour.md)<br>3. [When you change something](when-you-change-something.md) |
| Deployer, who configures and deploys | 1. [Deployer guide](deployer-guide.md)<br>2. [1. Prepare](deploy/prepare.md), [2. Deploy](deploy/deploy.md) and [3. Hand over](deploy/hand-over.md), in this order<br>3. [When a deploy step fails](deploy/when-a-step-fails.md) when a step does not give its result |

</div>

## All pages

In order to find a page that is not on your reading path, use the menu, search, or the list below, which follows the menu.

??? note "Every page, by menu section"

    - Use HIBA: [Ask a question](system/journey-employee.md), [Chat messages and when they show](system/chat-messages.md), [Publish, change or remove a page](system/journey-content-owner.md), [Query the API directly](call-the-api-by-hand.md)
    - How it works: [Architecture](system/architecture.md), [Importing and indexing](system/importing-and-indexing.md), [Answering](system/answering.md), [Cost](system/cost.md), [Chat widget](system/chat-widget.md), [AWS resources](system/aws-resources.md), [Sync reference](system/sync-reference.md), [Question path reference](system/question-path-reference.md)
    - Deploy: [Deployer guide](deployer-guide.md), [1. Prepare the deploy](deploy/prepare.md), [2. Deploy through GitLab CI](deploy/deploy.md), [3. Hand over to the Owner](deploy/hand-over.md), [When a deploy step fails](deploy/when-a-step-fails.md), [Configuration reference](deploy/configuration-reference.md), [Sources and tokens](sources-and-tokens.md), [Release checks](release-checks.md), [Company evaluation set](deploy/company-evaluation-set.md), [GitLab CI pipeline](ci-pipeline.md)
    - Develop: [Developer getting started](developer-getting-started.md), [Code tour](system/code-tour.md), [Repo explorer](system/repo-explorer.html), [Code](system/code.md), [Domain model](domain-model.md), [Languages and dependencies](languages-and-dependencies.md), [Update the dev account](deploy-dev-from-a-laptop.md), [Set up a new dev account](new-dev-account.md), [When you change something](when-you-change-something.md), [Probe recipes](probe-recipes.md), [Rules for developers and agents](agent-rules.md), [Writing style](writing-style.md), [ADR template](adr/template.md)
    - Operate: [Alarms](RUNBOOK.md), [Operations](operations.md), [Failure modes](system/failure-modes.md), [Failure modes: document path](system/failure-modes-document-path.md), [Failure modes: question path](system/failure-modes-question-path.md), [Personal data and retention](system/data-flow-inventory.md)
    - Decide: [Status, risks and owner actions](system/status-and-risks.md), [Requirements](system/requirements.md), [Why this design](system/why-this-design.md), [Current decisions](current-decisions.md), [Ideas for answer quality](quality-roadmap.md), [ADRs](adr/index.md)

## Outside the docs site

In order to read the pages that are not on the site, open them in your clone or on the repository host. Each path in the table starts at the repository root.

| Page | What it answers |
|---|---|
| `frontend/packages/backstage-plugin-rag/README.md` | How to install the chat widget and its backend plugin in Backstage |
| `frontend/README.md` | Which packages the frontend has and how to build them |
| `ingestion/README.md` | What the importers do, and where their rules and environment are described |
| `contracts/README.md` | Which values and file formats the query Lambda, the infrastructure, the ingestion code and the chat plugins share, and who reads each |
| `skills/ask-hiba/SKILL.md` | The agent skill that sends a question to HIBA and returns the cited answer |
| `sample-corpus/README.md` | The invented Meridian handbook. A dev deploy with no GitLab project configured copies it into the Corpus bucket |
| `sample-confluence/README.md` | The 10 invented Confluence pages. A dev deploy does not load them: a person copies them into the Corpus bucket by hand |
| `assets/rag-system-overview-illustrations/README.md` | 3 pictures of the sync, the answer and the guardrail grounding check |
| `presentation/README.md` | The design review deck and how to present it |
