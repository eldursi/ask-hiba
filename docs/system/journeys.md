# User journeys

These pages follow 3 people through the system, 1 step at a time.

- **The employee** asks a question.
- **The content owner** publishes, changes or removes a page.
- **The deployer and the owner** change the settings and deploy.

Each journey describes what the person does and what happens as a result. Readers who need the code and its entry points can use the [system map](system-map.md) and the [architecture reference](architecture.md), and the [glossary](../glossary.md) defines the terms.

## The 3 people and where their journeys meet

The journeys meet at 3 places:

- **The corpus** connects the content owner to the employee.
- **The API** connects the employee to the system.
- **The deployment** connects the owner and the deployer to both.

**Part 1 of 2 - how the employee and the content owner reach the corpus.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  EMP["Employee<br/>asks questions in Backstage"]
  CO["Content owner<br/>writes pages in GitLab or Confluence"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    CORPUS["The corpus<br/>S3 files and the Knowledge Base"]
    SYNC["The sync<br/>twice a day"]
  end

  EMP -->|"Journey 1: question,<br/>answer, feedback"| API
  API -->|"reads passages"| CORPUS
  CO -->|"Journey 2: publish,<br/>change, remove"| SYNC
  SYNC -->|"writes changed pages only"| CORPUS
```

**Part 2 of 2 - how the owner and the deployer shape the system.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  DEP["Owner and deployer<br/>choose sources, set limits, deploy"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    SYNC["The sync<br/>twice a day"]
    DEPLOY["The deployment<br/>2 CDK stacks and the Allowlist"]
  end

  DEP -->|"Journey 3: settings and<br/>deploy"| DEPLOY
  DEPLOY -.->|"defines which sources<br/>the sync may read"| SYNC
  DEPLOY -.->|"defines the cap, the<br/>model and the protection<br/>mode"| API
```

---

## The 3 journeys

| Journey | Who | Starts at | What the page shows | Read it to learn |
|---|---|---|---|---|
| [1. An employee asks a question](journey-employee.md) | Employee | The Backstage chat "HIBA" | How to ask, read citations, give feedback and respond to common outcomes. | What an employee sees, and why |
| [2. A content owner publishes, changes or removes a page](journey-content-owner.md) | Content owner | A saved page. There is no webhook: the sync reads the source twice a day | How changes reach answers, what happens when a sync fails, and how to withdraw content urgently. | When a change becomes answerable |
| [3. The deployer and the owner](journey-deployer-owner.md) | Deployer and owner | The owner's decisions. The deployer puts them in 1 file and deploys | How a source, the cap, the budget and the model are set, then validated and deployed: production through GitLab CI, dev from a laptop. | Which settings exist, and which checks run before a deploy |
