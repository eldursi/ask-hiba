# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

An employee asks a question in Backstage, the company's documentation website, and HIBA answers with citations back to the source pages. When the imported pages cannot support an answer, HIBA refuses to answer. We import the pages that changed twice a day, and an organisation-wide daily cap and a monthly budget limit the cost.

## Start here

Every new reader reads the same 4 pages first, in this order. None of them needs AWS access, and each page links to the next one.

1. [System map](system/system-map.md): the parts of HIBA, where each part runs and who can call the API.
2. [Repo explorer](system/repo-explorer.html): players that step 1 question, 1 sync and 1 alarm through the system, the people and their journeys, what every file in the repository does, and a Code path map that draws the question, sync and operations paths as a picture you can rotate, with the code behind each part.
3. [Code tour](system/code-tour.md): 1 question followed through the code, from the chat to the answer, with a worked example that follows a sample document and a sample question from start to end.
4. [Glossary](glossary.md): the meaning of each word, such as Spend stop and Last complete sync. Keep it open while you read. The site shows the file `GLOSSARY.md` from the repository root.

## Reading paths by role

After the 4 pages above, find your role in the table and read its pages in order.

| You are | Your reading path |
|---|---|
| Employee, who asks questions | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap for employees and the people who support them, and [Chat messages](system/chat-messages.md) lists every message the chat shows. |
| Content owner, who writes the source pages | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| Owner, who decides scope, cost and risk | 1. [Requirements](system/requirements.md)<br>2. [Status and risks](system/status-and-risks.md)<br>3. [Owner checklist](owner-checklist.md)<br>Then: [Why this design](system/why-this-design.md), [Cost](system/cost.md) and the [Current decisions](decision-log.md#current-decisions) |
| Owner, when an alarm fires | 1. [Alarms](RUNBOOK.md)<br>2. [Operations procedures](operations.md)<br>3. [Failure modes](system/failure-modes.md) |
| Developer, who changes the code | 1. The [domain model](domain-model.md)<br>2. [Rules for developers and agents](agent-rules.md), then the `AGENTS.md` of the folder you change<br>3. [When you change something](when-you-change-something.md)<br>4. [Architecture reference](system/architecture.md) and [diagrams](system/diagrams.md)<br>5. [Writing style](writing-style.md) before you write docs<br>To deploy your change: [Set up a new dev account](new-dev-account.md) the first time, then [Update the dev account](deploy-dev-from-a-laptop.md). The README section "Developer setup" lists the commands that run the code. |
| Deployer, who configures and deploys | 1. [Deployer guide](deployer-guide.md)<br>2. [1. Prepare](deploy/prepare.md), [2. Deploy](deploy/deploy.md) and [3. Hand over](deploy/hand-over.md), in this order<br>3. [When a deploy step fails](deploy/when-a-step-fails.md) when a step does not give its result<br>Then: [Release checks](release-checks.md) and the [company evaluation set](deploy/company-evaluation-set.md) |

## All documentation

Each table below follows the site menu and lists every page with the question it answers. The Start here pages are the numbered list at the top of this page.

### Use HIBA

| Page | What it answers |
|---|---|
| [Ask a question](system/journey-employee.md) | What an employee sees: citations, refusals, feedback and the daily cap, and what HIBA cannot answer |
| [Chat messages and when they show](system/chat-messages.md) | The exact wording of every reply, warning and error in the chat, and what makes each one show |
| [Publish, change or remove a page](system/journey-content-owner.md) | How a content owner changes what HIBA can answer from |
| [Call the API by hand](call-the-api-by-hand.md) | How to send a question or feedback to the API without the chat, and how to read the reply |

### How it works

| Page | What it answers |
|---|---|
| [Architecture reference](system/architecture.md) | How the system is built, stage by stage, and which file holds each part |
| [Sync design](system/sync-design.md) | How the sync imports each source and starts indexing, its state files, locks and limits |
| [Chat widget](system/chat-widget.md) | Why the chat is 2 Backstage plugins, and how the widget looks and behaves |
| [Diagrams](system/diagrams.md) | The system drawn from the code, 1 view per question |
| [Domain model](domain-model.md) | Which code builds each glossary term, and the rules that tests check |
| [AWS services used](system/services.md) | Every AWS resource, model and outside service, with its console name |
| [Languages and dependencies](system/dependencies.md) | Why we use TypeScript and Python, which packages we use and what each risks |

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
| [Release checks](release-checks.md) | What to check after each deploy, and what must be proven before Users get access |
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
| [Alarms](RUNBOOK.md) | What each alarm means and the first action for it |
| [Operations procedures](operations.md) | How to diagnose a user report, stop spend, remove content, start a sync, roll back, recover and tear down |
| [Failure modes](system/failure-modes.md) | The overview of what can fail and what each failure returns, with security and operations failures |
| [Failure modes: document path](system/failure-modes-document-path.md) | Where the sync can fail, what the Owner sees and how to probe it |
| [Failure modes: question path](system/failure-modes-question-path.md) | Where a question can fail, what the reader gets and how to probe it |
| [Personal data and retention](system/data-flow-inventory.md) | Which personal data the system keeps, where and for how long |

### Decide

| Page | What it answers |
|---|---|
| [Requirements](system/requirements.md) | What HIBA must do and how well, and whether we meet each requirement |
| [Requirements evidence](system/requirements-evidence.md) | Which code, settings, tests and decisions meet each requirement |
| [Status and risks](system/status-and-risks.md) | What runs where, what is proven live, what is not, and which risks are open |
| [Owner checklist](owner-checklist.md) | The open decisions and actions that only the Owner can take |
| [Why this design](system/why-this-design.md) | Why we built HIBA on a Bedrock Knowledge Base on S3 Vectors, and not on another option |
| [Cost](system/cost.md) | How we limit spend, and what a question and a month cost |
| [Decision log](decision-log.md) | Which choices are current, and why each choice was made |
| [ADRs](adr/index.md) | The architecture decision records, grouped by theme, with the rule each one sets |

### Outside the docs site

These pages live in the repository and not on this site. Open them in your clone or on the repository host, at the path shown. Each path starts at the repository root.

| Page | What it answers |
|---|---|
| `frontend/packages/backstage-plugin-rag/README.md` | How to install the chat widget and its backend plugin in Backstage |
| `frontend/README.md` | Which packages the frontend has and how to build them |
| `ingestion/README.md` | What the importers do, and where their rules and environment are described |
| `contracts/README.md` | Which values and file formats the query Lambda, the infrastructure, the ingestion code and the chat plugins share, and who reads each |
| `skills/ask-hiba/SKILL.md` | The agent skill that sends 1 question to HIBA and returns the cited answer |
| `sample-corpus/README.md` | The invented Meridian handbook. A dev deploy with no GitLab project configured copies it into the Corpus bucket |
| `sample-confluence/README.md` | The 10 invented Confluence pages. A dev deploy does not load them: a person copies them into the Corpus bucket by hand |
| `assets/rag-system-overview-illustrations/README.md` | 3 pictures of the sync, the answer and the grounding check |
| `presentation/README.md` | The design review deck and how to present it |
