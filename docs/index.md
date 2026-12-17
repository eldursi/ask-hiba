# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

Employees ask questions in the chat inside Backstage, the company's documentation website, and each reply is either an answer with cited sources or a [Refusal](glossary.md).

In order to keep the index in line with the pages, we import the pages that changed twice a day. In order to limit cost, we set an organisation-wide daily question limit and a monthly budget.

## Start here

Every new reader starts with these 4 pages, in this order, and none of them needs AWS access.

1. [System map](system/system-map.md): the parts of the HIBA system, where each part runs and who can call the API.
2. [Repo explorer](system/repo-explorer.html): step-by-step animations that follow a question, a sync and an alarm through the system, the people and their journeys, and what every file in the repository does. Its Code path map shows the question, sync and operations paths as a picture you can rotate, with the code behind each part.
3. [Code tour](system/code-tour.md): a question followed through the code, from the chat to the answer, with a worked example that follows a sample document and a sample question from start to end.
4. [Glossary](glossary.md): the meaning of each term, such as Spend stop and Last complete sync. Keep it open while you read the other pages.

## Reading paths by role

After the 4 Start here pages, find your role in the table and read its pages in the order given.

| You are | Your reading path |
|---|---|
| Employee, who asks questions | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap for employees and the people who support them, and [Chat messages](system/chat-messages.md) lists every message the chat shows. |
| Content owner, who writes the source pages | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| Owner, who decides scope, cost and risk | 1. [Requirements](system/requirements.md)<br>2. [Status and risks](system/status-and-risks.md)<br>3. [Owner checklist](owner-checklist.md)<br>Then: [Why this design](system/why-this-design.md), [Cost](system/cost.md) and the [Current decisions](current-decisions.md) |
| Owner, when an alarm fires | 1. [Alarms](RUNBOOK.md)<br>2. [Operations procedures](operations.md)<br>3. [Failure modes](system/failure-modes.md) |
| Developer, who changes the code | 1. The [domain model](domain-model.md)<br>2. [Rules for developers and agents](agent-rules.md), then the `AGENTS.md` of the folder you change<br>3. [When you change something](when-you-change-something.md)<br>4. [Code](system/code.md), then [Architecture](system/architecture.md), [Importing and indexing](system/importing-and-indexing.md) and [Answering](system/answering.md)<br>5. [Writing style](writing-style.md) before you write docs<br>To deploy your change: [Set up a new dev account](new-dev-account.md) the first time, then [Update the dev account](deploy-dev-from-a-laptop.md). The README section "Developer setup" lists the commands that run the code. |
| Deployer, who configures and deploys | 1. [Deployer guide](deployer-guide.md)<br>2. [1. Prepare](deploy/prepare.md), [2. Deploy](deploy/deploy.md) and [3. Hand over](deploy/hand-over.md), in this order<br>3. [When a deploy step fails](deploy/when-a-step-fails.md) when a step does not give its result<br>Then: [Release checks](release-checks.md) and the [company evaluation set](deploy/company-evaluation-set.md) |

## All documentation

In order to find a page by the question it answers, read the What it answers column in the table that fits your task.

### Use HIBA

| Page | What it answers |
|---|---|
| [Ask a question](system/journey-employee.md) | What an employee sees: citations, refusals, feedback and the daily cap, and what HIBA cannot answer |
| [Chat messages and when they show](system/chat-messages.md) | The exact wording of every reply, warning and error in the chat, and what makes each one show |
| [Publish, change or remove a page](system/journey-content-owner.md) | How a content owner changes what HIBA can answer from |
| [Query the API directly](call-the-api-by-hand.md) | How to send a question or feedback to the API without the chat, and how to read the reply |

### How it works

| Page | What it answers |
|---|---|
| [Architecture](system/architecture.md) | The system on AWS, the RAG pipeline, every AWS resource, model and outside service with its console name, the deploy-time checks, and the languages and packages we use |
| [Importing and indexing](system/importing-and-indexing.md) | How the sync imports each source and starts indexing, its state files, locks and limits, and the diagrams of the sync |
| [Answering](system/answering.md) | How the query Lambda answers a question, the RAG pipeline stages at question time, the limits and cost controls, and the diagrams of the question path |
| [Chat widget](system/chat-widget.md) | Why the chat is 2 Backstage plugins, and how the widget looks and behaves |
| [Code](system/code.md) | The rules of structure, what each folder owns, how the code depends on itself, and where it can be extended |
| [Domain model](domain-model.md) | Which code builds each glossary term, and the rules that tests check |

### Deploy

| Page | What it answers |
|---|---|
| [Deployer guide](deployer-guide.md) | Where a deploy to the company account starts, what the Deployer may change, and the order of the phase pages. The site shows the file `DEPLOYER.md` from the repository root. |
| [1. Prepare](deploy/prepare.md) | Which answers to get from the Owner, and how to fill and check the deployment file |
| [2. Deploy](deploy/deploy.md) | How to set up the GitLab project and run the deploy until both stacks exist |
| [3. Hand over](deploy/hand-over.md) | What to set and check after the deploy before the Owner opens access |
| [When a deploy step fails](deploy/when-a-step-fails.md) | What to do when a deploy step does not give its expected result |
| [Company evaluation set](deploy/company-evaluation-set.md) | How to build and run the Evaluation set for the company pages |
| [Configuration reference](deploy/configuration-reference.md) | What each setting, context key, environment variable and secret does, with its range and default |
| [Sources and tokens](sources-and-tokens.md) | What each source needs, its token and its settings |
| [Release checks](release-checks.md) | What to check after each deploy, and what must be checked before Users get access |
| [GitLab CI pipeline](ci-pipeline.md) | What each CI job does and when production deploys |

### Develop

| Page | What it answers |
|---|---|
| [Update the dev account](deploy-dev-from-a-laptop.md) | How a developer deploys a change to dev from a laptop, tests it and rolls it back |
| [Set up a new dev account](new-dev-account.md) | How to prepare a new dev AWS account and deploy HIBA to it the first time |
| [When you change something](when-you-change-something.md) | Where each kind of change goes in the code, and which pages and checks to update with it |
| [Probe recipes](probe-recipes.md) | Which commands show a failure on purpose on the dev deployment, and how to restore after each |
| [Rules for developers and agents](agent-rules.md) | The rules for changing the code, and where to read before each change. The site shows the file `AGENTS.md` from the repository root. |
| [Writing style](writing-style.md) | How we write documentation and ADRs |
| [Ideas for answer quality](quality-roadmap.md) | Which changes could raise answer quality, and what each needs |

### Operate

| Page | What it answers |
|---|---|
| [Alarms](RUNBOOK.md) | What each alarm means and what to check or do first |
| [Operations procedures](operations.md) | How to diagnose a user report, stop spend, remove content, start a sync, roll back, recover and tear down |
| [Failure modes](system/failure-modes.md) | The overview of what can fail and what each failure returns, with security and operations failures |
| [Failure modes: document path](system/failure-modes-document-path.md) | Where the sync can fail, what the Owner sees and how to probe it |
| [Failure modes: question path](system/failure-modes-question-path.md) | Where a question can fail, what the reader gets and how to probe it |
| [Personal data and retention](system/data-flow-inventory.md) | Which personal data the system keeps, where and for how long |

### Decide

| Page | What it answers |
|---|---|
| [Requirements](system/requirements.md) | What HIBA must do and how well |
| [Requirements evidence](system/requirements-evidence.md) | Which code, settings, tests and decisions meet each requirement |
| [Status and risks](system/status-and-risks.md) | What runs where, what is outstanding, and which risks remain |
| [Owner checklist](owner-checklist.md) | The outstanding decisions and actions that only the Owner can take |
| [Why this design](system/why-this-design.md) | Why we built HIBA on a Bedrock Knowledge Base on S3 Vectors, and not on another option |
| [Cost](system/cost.md) | How we limit spend, and what a question and a month cost |
| [Current decisions](current-decisions.md) | Which choices are current, each in one row |
| [Decision log](decision-log.md) | Why each choice was made |
| [ADRs](adr/index.md) | The architecture decision records, grouped by theme, with the rule each one sets |

### Outside the docs site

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
