---
hide:
  - navigation
  - toc
---

<div class="hiba-home" markdown>

<div class="hiba-home-hero" markdown>

<div class="hiba-home-hero-copy" markdown>

# Home of Intelligent Business Answers (HIBA)

<p class="hiba-home-tagline">Answers with citations from our own documentation</p>

HIBA answers employees' questions in Backstage from the GitLab Markdown and Confluence pages we import. When those pages do not support an answer, it returns a refusal.

<div class="hiba-actions" markdown>
[How to ask a question](system/journey-employee.md)
</div>

</div>

<figure class="hiba-home-shot">
<div class="hiba-home-shot-crop">
<a href="assets/chat-messages/answer-crop.png"><img src="assets/chat-messages/answer-crop.png" alt="The HIBA chat in Backstage answering a question, with 1 cited source"></a>
</div>
<figcaption>The chat in Backstage. <a href="system/chat-messages.html">All chat messages</a></figcaption>
</figure>

</div>

## Journeys

<div class="hiba-role-cards" markdown>

| Journey | Where to go |
|---|---|
| Ask questions in Backstage | Ask questions in the Backstage chat. [Ask a question](system/journey-employee.md) explains citations, refusals, feedback and the daily cap. [Chat messages](system/chat-messages.md) explains the messages the chat shows. |
| Publish or update source pages | [Publish, change or remove a page](system/journey-content-owner.md) explains how page edits, deletions and deprecation reach answers. Adding or removing a GitLab project or Confluence space is an Owner change in [Configure sources and tokens](sources-and-tokens.md). |
| Review cost, risks and open decisions | 1. [Status, risks and Owner actions](system/status-and-risks.md)<br>2. [Requirements](system/requirements.md) and [ADR-0016](adr/0016-the-system-is-2-stacks-around-a-knowledge-base-on-our-own-s3-vector-bucket.md)<br>3. [Cost](system/cost.md) and the [ADRs](adr/index.md) |
| Install the chat in Backstage | [Chat widget](system/chat-widget.md) explains the frontend and backend plugins. The install steps are in the plugin README listed under [Outside the docs site](#outside-the-docs-site). |
| Respond to an alarm or incident | 1. [Alarms](RUNBOOK.md)<br>2. [Operations](operations.md)<br>3. [Failure modes](system/failure-modes.md) |
| Develop and change the code | 1. [Developer getting started](developer-getting-started.md)<br>2. [Code tour](system/code-tour.md)<br>3. [When you change something](when-you-change-something.md) |
| Deploy to the production account | 1. [Deployment guide](deployer-guide.md)<br>2. [Prepare the deploy](deploy/prepare.md), [Deploy through GitLab CI](deploy/deploy.md) and [Verify and go live](deploy/hand-over.md), in this order<br>3. [When a deploy step fails](deploy/when-a-step-fails.md) when a step does not produce the expected result<br>4. [Checks to run after the rebuild](system/status-and-risks.md#checks-to-run-after-the-rebuild) for the checks the Owner runs in the production account |

</div>

<div class="hiba-bento" markdown>

<div class="hiba-tile hiba-tile--start" markdown>

<span class="hiba-eyebrow">Optional orientation · 2 pages, no AWS access needed</span>

## How the 2 stacks fit together

The [AWS architecture](system/architecture.md) explains where each part runs and shows every AWS service on the question and sync paths, and the [Glossary](glossary.md) gives the meaning of each term, such as the Spend stop and the last complete sync.

<div class="hiba-mini-arch">
  <div class="hiba-arch-box"><strong>AskHibaIngestionStack</strong><span>GitLab and Confluence to S3 and Knowledge Base</span></div>
  <span class="hiba-arch-arrow" aria-hidden="true">→</span>
  <div class="hiba-arch-box"><strong>S3 Vectors</strong><span>Semantic chunks and hybrid search</span></div>
  <span class="hiba-arch-arrow" aria-hidden="true">→</span>
  <div class="hiba-arch-box"><strong>AskHibaRetrievalStack</strong><span>Query Lambda, Answer policy and audit</span></div>
</div>

<div class="hiba-actions" markdown>
[Read AWS architecture](system/architecture.md)
[Open Glossary](glossary.md)
</div>

</div>

<div class="hiba-tile hiba-tile--specs" markdown>

<span class="hiba-eyebrow">At a glance</span>

<a id="fixed-rules-of-the-system"></a>

## How HIBA operates

<div class="hiba-specs">
  <div class="hiba-spec"><span class="hiba-spec-val">EU deployment</span><span class="hiba-spec-lbl">Stacks deploy to Ireland (eu-west-1), and model calls stay in EU Regions. <a href="system/aws-resources.html">AWS resources</a>, <a href="system/data-flow-inventory.html">Personal data and retention</a></span></div>
  <div class="hiba-spec"><span class="hiba-spec-val">Scheduled sync</span><span class="hiba-spec-lbl">Twice a day, once enabled. <a href="system/importing-and-indexing.html">Importing and indexing</a></span></div>
  <div class="hiba-spec"><span class="hiba-spec-val">Grounding check</span><span class="hiba-spec-lbl">A failed check returns a refusal. <a href="system/answering.html">Answering</a></span></div>
  <div class="hiba-spec"><span class="hiba-spec-val">Spending controls</span><span class="hiba-spec-lbl">A daily question cap, and a Spend stop when the monthly budget runs out. <a href="system/cost.html">Cost</a></span></div>
</div>

</div>

<div class="hiba-tile hiba-tile--explorer" markdown>

<div class="hiba-explorer-copy" markdown>

<span class="hiba-eyebrow">Interactive walkthroughs</span>

## Step through a question, a sync, an alarm or every file

The offline [Repo explorer](system/repo-explorer.html) steps through a [question](system/repo-explorer.html#question), a [sync](system/repo-explorer.html#sync), an [alarm](system/repo-explorer.html#ops) or any [file](system/repo-explorer.html#repo).

</div>

<div class="hiba-actions" markdown>
[Open Repo explorer](system/repo-explorer.html)
[Code tour](system/code-tour.md)
</div>

</div>

</div>

## All pages

??? note "Every page, by menu section"

    - Start here: [Developer getting started](developer-getting-started.md), [AWS architecture](system/architecture.md), [Glossary](glossary.md)
    - Use HIBA: [Ask a question](system/journey-employee.md), [Chat messages and when they show](system/chat-messages.md), [Publish, change or remove a page](system/journey-content-owner.md)
    - How it works: [Importing and indexing](system/importing-and-indexing.md), [Answering](system/answering.md), [Cost](system/cost.md), [Chat widget](system/chat-widget.md), [AWS resources](system/aws-resources.md), [Sync reference](system/sync-reference.md), [Sync machines](system/sync-machines.md), [Sync lock, state file and limits](system/sync-lock-state-and-limits.md), [Question path reference](system/question-path-reference.md)
    - Deploy: [Deployment guide](deployer-guide.md), [Prepare the deploy](deploy/prepare.md), [Deploy through GitLab CI](deploy/deploy.md), [Verify and go live](deploy/hand-over.md), [Status, risks and Owner actions](system/status-and-risks.md), [Change a running system](deploy/change-a-running-system.md), [Rebuild the production stacks under the service name](deploy/rename-cutover.md), [When a deploy step fails](deploy/when-a-step-fails.md), [Checks to run after the rebuild](system/status-and-risks.md#checks-to-run-after-the-rebuild), [Configuration reference](deploy/configuration-reference.md), [Configure sources and tokens](sources-and-tokens.md), [Release checks](release-checks.md), [Build the company evaluation set](deploy/company-evaluation-set.md), [GitLab CI pipeline](ci-pipeline.md)
    - Develop: [Code tour](system/code-tour.md), [Repo explorer](system/repo-explorer.html), [Code](system/code.md), [Set up a new dev account](new-dev-account.md), [Update the dev account](deploy-dev-from-a-laptop.md), [When you change something](when-you-change-something.md), [Query the API directly](call-the-api-by-hand.md), [Test failures in dev](failure-tests.md), [Writing style](writing-style.md), [ADR template](adr/template.md)
    - Operate: [Alarms](RUNBOOK.md), [Operations](operations.md), [Roll back, recover and delete](operations-change-and-recover.md), [Failure modes](system/failure-modes.md), [Failure modes of the document path](system/failure-modes-document-path.md), [Failure modes of the question path](system/failure-modes-question-path.md)
    - Decide: [Requirements](system/requirements.md), [Personal data and retention](system/data-flow-inventory.md), [ADRs](adr/index.md)

## Outside the docs site

These pages are not on the site. Open them in your clone or on the repository host; each path starts at the repository root.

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
