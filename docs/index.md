# HIBA

HIBA is short for Home of Intelligent Business Answers. It answers employees' questions from the GitLab Markdown and Confluence pages that we import, and it runs on AWS in `eu-west-1`.

An employee asks a question in Backstage, and HIBA answers with citations back to the source pages. When the imported pages cannot support an answer, HIBA refuses to answer. We import the pages that changed twice a day, and an organisation-wide daily cap and a monthly budget limit the cost.

## Start here

Every new reader reads the same 4 pages first, in this order. None of them needs AWS access. Each page links to the next one.

1. [System map](system/system-map.md): the parts of HIBA, where each part runs, what works today and what is still to prove.
2. [Repo explorer](system/repo-explorer.html): a question, a sync and an alarm step by step, and what every file in the repository does. Its Code path map tab shows the same paths as a picture that you can rotate.
3. [Code tour](system/code-tour.md): 1 question followed through the code, from the chat to the answer, with a worked example that follows a sample document and a sample question from start to end.
4. [Glossary](glossary.md): the meaning of each word, such as Spend stop and Last complete sync. Keep it open while you read.

## Reading paths by role

After the 4 pages above, find your role in the table and read its pages in order.

| You are | Your reading path |
|---|---|
| **Employee** (asks questions) | You ask in the Backstage chat, which needs no documentation. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap for employees and the people who support them. |
| **Content owner** (writes the source pages) | 1. [Publish, change or remove a page](system/journey-content-owner.md)<br>2. [Sources and tokens](sources-and-tokens.md) |
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md)<br>2. [Functional requirements](system/functional-requirements.md) and [non-functional requirements](system/non-functional-requirements.md)<br>3. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Current decisions](decision-log.md#current-decisions) |
| **Owner, when an alarm fires** | 1. [Runbook](RUNBOOK.md)<br>2. [Failure modes](system/failure-modes.md) |
| **Developer** (changes the code) | 1. The [domain model](domain-model.md)<br>2. [Rules for developers and agents](agent-rules.md), then the `AGENTS.md` of the folder you change<br>3. [Architecture reference](system/architecture.md) and [diagrams](system/diagrams.md)<br>4. [Writing style](writing-style.md) before you write docs<br>The README section "Developer setup" lists the commands that run the code. |
| **Deployer** (configures and deploys) | 1. [Deployer guide](deployer-guide.md)<br>2. [Sources and tokens](sources-and-tokens.md)<br>3. [Checks before access opens](checks-before-access.md) and [Release checks](release-checks.md)<br>Then: [CI pipeline](ci-pipeline.md) |

## All documentation

Each table below follows the site menu and lists every page with the question it answers.

### Start here

| Page | What it answers |
|---|---|
| [System map](system/system-map.md) | What HIBA is, its parts and paths, and what runs today |
| [Repo explorer](system/repo-explorer.html) | How a question, a sync and an alarm move through the system, and what each file does |
| [Code tour](system/code-tour.md) | Which code handles 1 question, step by step |
| [Glossary](glossary.md) | What each word means |

### Use HIBA

| Page | What it answers |
|---|---|
| [Ask a question](system/journey-employee.md) | What an employee sees: citations, refusals, feedback and the daily cap |
| [Publish, change or remove a page](system/journey-content-owner.md) | How a content owner changes what HIBA can answer from |
| [Use HIBA from an AI coding tool](connect-ai-coding-tool.md) | How to connect Claude Code, Cursor or Kiro to the dev test gateway |

### How it works

| Page | What it answers |
|---|---|
| [Architecture reference](system/architecture.md) | How the system is built, stage by stage, and which file holds each part |
| [Diagrams](system/diagrams.md) | The system drawn from the code, 1 view per question |
| [Domain model](domain-model.md) | Which code builds each glossary term, and the rules that tests check |
| [AWS services used](system/services.md) | Every AWS resource, model and outside service, with its console name |
| [Languages and dependencies](system/dependencies.md) | Why we use TypeScript and Python, which packages we use and what each risks |

### Deploy

| Page | What it answers |
|---|---|
| [Deployer guide](deployer-guide.md) | How to configure and deploy HIBA in the company account |
| [Sources and tokens](sources-and-tokens.md) | How to connect GitLab and Confluence, and how to rotate the tokens |
| [Checks before access opens](checks-before-access.md) | What must pass before employees get access, and how to roll back |
| [Release checks](release-checks.md) | What to check after each deploy |
| [GitLab CI pipeline](ci-pipeline.md) | What each CI job does and when production deploys |
| [Deploy to a dev account from a laptop](deploy-dev-from-a-laptop.md) | How a developer deploys dev from a laptop |

### Operate

| Page | What it answers |
|---|---|
| [Runbook](RUNBOOK.md) | What each alarm means and the first action for it |
| [Failure modes](system/failure-modes.md) | What can fail, what the user sees and how to probe it |
| [Personal data and retention](system/data-flow-inventory.md) | Which personal data the system keeps, where and for how long |

### Decide

| Page | What it answers |
|---|---|
| [Functional requirements](system/functional-requirements.md) | What the system must do |
| [Non-functional requirements](system/non-functional-requirements.md) | How well the system must do it: cost, speed, freshness, safety |
| [Owner checklist](owner-checklist.md) | The open decisions and actions that only the owner can take |
| [Alternatives and cost](system/alternatives-and-cost.md) | Which options we rejected, and what the system costs |
| [Open ideas for answer quality](quality-roadmap.md) | Which changes could raise answer quality, and what each needs |
| [Decision log](decision-log.md) | Why each choice was made. It lists every ADR |

### Contribute

| Page | What it answers |
|---|---|
| [Rules for developers and agents](agent-rules.md) | The rules for changing the code, and where to read before each change |
| [Writing style](writing-style.md) | How we write documentation and ADRs |

### Outside the docs site

These pages live in the repository and not on this site. Open them in your clone or on the repository host, at the path shown.

| Page | What it answers |
|---|---|
| `deployment/README.md` | Which optional keys `production.json` accepts, and how the CI check works |
| `bruno/README.md` | How to call the deployed API by hand with Bruno |
| `scripts/README-try-it.md` | How to test the dev system from a laptop with a step-by-step wizard |
| `frontend/packages/backstage-plugin-rag/README.md` | How to install the chat widget in Backstage |
| `frontend/docs/backstage-chat-ui-design.md` | How the chat widget behaves in Backstage, and what is not built |
| `frontend/docs/why-the-frontend-is-shaped-this-way.md` | Why the frontend is 2 Backstage plugins, and why the backend plugin exists |
| `ingestion/README.md` | How the importers copy source pages into the Corpus bucket |
| `skills/ask-hiba/` | The agent skill that sends 1 question to HIBA and returns the cited answer |
| `frontend/README.md` | Which packages the frontend has and how to build them |
| `sample-corpus/README.md` | The invented Meridian handbook that a dev deploy imports from GitLab |
| `sample-confluence/README.md` | The 10 invented Confluence pages that a dev deploy imports |
| `assets/rag-system-overview-illustrations/README.md` | 3 pictures of the sync, the answer and the grounding check |
