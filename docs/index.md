---
hide:
  - navigation
  - toc
  - footer
---

<div class="hiba-home" markdown>

<div class="hiba-home-hero" markdown>

<div class="hiba-home-intro" markdown>

<span class="hiba-eyebrow">Internal knowledge assistant</span>

# Home of Intelligent Business Answers (HIBA)

Answers from your team's GitLab and Confluence pages, delivered in Backstage with cited sources.

<div class="hiba-actions" markdown>
[Get started](system/journey-employee.md)
[View architecture →](system/architecture.md)
</div>

</div>

<aside class="hiba-answer-example" aria-labelledby="example-answer-title">
  <div class="hiba-example-heading"><h2 id="example-answer-title">Example answer</h2><span class="hiba-example-badge">Illustrative</span></div>
  <p class="hiba-example-question">Where is the release checklist?</p>
  <p>The release guide covers preparation, checks and handover.</p>
  <a class="hiba-example-source" href="deployer-guide.html">[1] Release guide</a>
</aside>

</div>

<a id="journeys"></a>

## Find your guide

Documentation for each task.

<div class="hiba-role-cards" markdown>

| Journey | Where to go |
|---|---|
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/><path d="M8 12h.01M12 12h.01M16 12h.01"/></svg><strong>Ask a question</strong> | Use chat, check citations and give feedback.<br>[Chat guide →](system/journey-employee.md) |
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 12h8M8 16h8"/></svg><strong>Publish a page</strong> | Keep imported source pages current.<br>[Publishing guide →](system/journey-content-owner.md) |
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V14h4v7ZM10 21V9h4v12ZM16 21V3h4v18Z"/></svg><strong>Costs and decisions</strong> | Review spending controls and open risks.<br>[Costs and risks →](system/status-and-risks.md) |
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4M12 2V1"/></svg><strong>Respond to an incident</strong> | Find checks and recovery procedures.<br>[Incident guides →](RUNBOOK.md) |
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 5-6 7 6 7m8-14 6 7-6 7m-3-16-2 18"/></svg><strong>Develop</strong> | Set up locally and follow the code.<br>[Developer guide →](developer-getting-started.md) |
| <svg class="hiba-guide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18H6a5 5 0 0 1-1-9.9A7 7 0 0 1 18.5 7a5.5 5.5 0 0 1-.5 11h-1M12 22V12m-4 4 4-4 4 4"/></svg><strong>Deploy</strong> | Prepare, deploy and verify HIBA.<br>[Deployment guide →](deployer-guide.md) |

</div>

<div class="hiba-bento" markdown>

<div class="hiba-walkthrough" markdown>

<span class="hiba-eyebrow">System walkthrough</span>

## Trace a question through HIBA

Follow retrieval, answer generation and source checks.

[Open Repo explorer →](system/repo-explorer.html)

</div>

<ol class="hiba-question-steps" aria-label="Question walkthrough">
  <li>Retrieve</li>
  <li>Generate</li>
  <li>Check</li>
  <li>Cite</li>
</ol>

</div>

## Reference

<div class="hiba-reference" markdown>

[Architecture →](system/architecture.md)
[Glossary →](glossary.md)
[All pages ↓](#all-pages)
[Architecture decisions →](adr/index.md)

</div>

<a id="all-pages"></a>

??? note "Every page, by menu section"

    - Start here: [Developer getting started](developer-getting-started.md), [AWS architecture](system/architecture.md), [Glossary](glossary.md)
    - Use HIBA: [Ask a question](system/journey-employee.md), [Chat messages and when they show](system/chat-messages.md), [Publish, change or remove a page](system/journey-content-owner.md), [Query the API directly](call-the-api-by-hand.md)
    - How it works: [Importing and indexing](system/importing-and-indexing.md), [Answering](system/answering.md), [Cost](system/cost.md), [Chat widget](system/chat-widget.md), [AWS resources](system/aws-resources.md), [Sync reference](system/sync-reference.md), [Question path reference](system/question-path-reference.md)
    - Deploy: [Deployment guide](deployer-guide.md), [1. Prepare the deploy](deploy/prepare.md), [2. Deploy through GitLab CI](deploy/deploy.md), [3. Verify and go live](deploy/hand-over.md), [Change a running system](deploy/change-a-running-system.md), [Rebuild under the service name](deploy/rename-cutover.md), [When a deploy step fails](deploy/when-a-step-fails.md), [To do in the production account](deploy/todo.md), [Configuration reference](deploy/configuration-reference.md), [Configure sources and tokens](sources-and-tokens.md), [Release checks](release-checks.md), [Build the company evaluation set](deploy/company-evaluation-set.md), [GitLab CI pipeline](ci-pipeline.md)
    - Develop: [Code tour](system/code-tour.md), [Repo explorer](system/repo-explorer.html), [Code](system/code.md), [Set up a new dev account](new-dev-account.md), [Update the dev account](deploy-dev-from-a-laptop.md), [When you change something](when-you-change-something.md), [Probe recipes](probe-recipes.md), [Writing style](writing-style.md), [ADR template](adr/template.md)
    - Operate: [Alarms](RUNBOOK.md), [Operations](operations.md), [Failure modes](system/failure-modes.md), [Failure modes: document path](system/failure-modes-document-path.md), [Failure modes: question path](system/failure-modes-question-path.md), [Personal data and retention](system/data-flow-inventory.md)
    - Decide: [Status, risks and owner actions](system/status-and-risks.md), [Requirements](system/requirements.md), [ADRs](adr/index.md)

??? note "Outside the docs site"

    In order to read the pages that are not on the site, open them in your clone or on the repository host. Each path in the table starts at the repository root.

    | Page | What it answers |
    |---|---|
    | `frontend/packages/backstage-plugin-ask-hiba/README.md` | How to install the chat widget and its backend plugin in Backstage |
    | `frontend/README.md` | Which packages the frontend has and how to build them |
    | `ingestion/README.md` | What the importers do, the front-matter contract, allowlists, how to add a source and tests |
    | `eval/README.md` | What the Evaluation scores, how to run `eval:live`, `eval:score` and `eval:draft`, and required IAM rights |
    | `contracts/README.md` | Which values and file formats the query Lambda, the infrastructure, the ingestion code and the chat plugins share, and who reads each |
    | `skills/ask-hiba/SKILL.md` | The agent skill that sends a question to HIBA and returns the cited answer |
    | `sample-corpus/README.md` | The invented Meridian handbook. A dev deploy with no GitLab project configured copies it into the Corpus bucket |
    | `sample-confluence/README.md` | The 10 invented Confluence pages. A dev deploy does not load them: a person copies them into the Corpus bucket by hand |
    | `assets/ask-hiba-overview-illustrations/README.md` | 3 pictures of the sync, the answer and the Grounding check |


</div>
