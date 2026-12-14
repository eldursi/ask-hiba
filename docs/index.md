# RAG System

This site documents an internal question-answering system over the GitLab Markdown and Confluence pages configured for import. It runs on Amazon Bedrock in AWS `eu-west-1`.
Employees, content owners, owners, deployers and developers read it. Find your role in the table below.

A user asks a question in plain English. The system answers with citations, or refuses when the indexed pages cannot support an answer.

## Who are you?

Choose the row that matches your work. Read the pages of that row in order.

| You are | Your reading path |
|---|---|
| **Owner** (decides scope, cost and risk) | 1. [System map](system/system-map.md)<br>2. [Requirements](system/functional-requirements.md) ([non&#8209;functional](system/non-functional-requirements.md))<br>3. [User journeys](system/journeys.md)<br>4. [Owner checklist](owner-checklist.md)<br>Then: [Alternatives and cost](system/alternatives-and-cost.md), [Decision log](decision-log.md) |
| **New team member** | 1. [System map](system/system-map.md)<br>2. [User journeys](system/journeys.md)<br>3. [The system on AWS](system/diagrams.md#the-system-on-aws)<br>Then: [System diagrams](system/diagrams.md), [Glossary](glossary.md) |
| **Developer** (changes the code) | 1. [System map](system/system-map.md)<br>2. [Code tour](system/code-tour.md)<br>3. [Architecture reference](system/architecture.md)<br>Then: [Builder rules (`AGENTS.md`)](agent-rules.md) |
| **Deployer** (configures and deploys) | 1. [Deployer guide (`DEPLOYER.md`)](deployer-guide.md)<br>2. [Sources and tokens](13_connecting_data_sources.md)<br>Then: [CI pipeline](ci-pipeline.md) |
| **On-call owner** | 1. [Runbook](RUNBOOK.md)<br>2. [Failure modes](system/failure-modes.md)<br>3. [System map](system/system-map.md) |
| **Content owner** (writes the source pages) | 1. [Content owner journey](system/journey-content-owner.md)<br>2. [Connect data sources](13_connecting_data_sources.md) |

Need a page that is not in a path? Use the site navigation or search.

## Overview pages

- [System map](system/system-map.md): the current state and the main paths. Start with its [status block](system/system-map.md#read-this-first-access-and-status).
- [User journeys](system/journeys.md): what each person does and sees.
- [System diagrams](system/diagrams.md): the AWS picture and the flows.
- [Architecture reference](system/architecture.md): the full design, by file and symbol.
- [Code tour](system/code-tour.md): 1 question followed through the code.
- [Current decisions](decision-log.md#current-decisions): the rules in force, with the reason for each.

## What the system does

The system gives an employee a grounded answer with citations back to the source document, or a refusal when the corpus cannot support an answer.

- **Follow-ups:** a follow-up in the same chat keeps the last 6 turns. That number is a setting, and the [data-flow inventory](system/data-flow-inventory.md) states the retention.
- **Search:** one search finds a passage by its words and by its meaning.
- **Route:** Backstage is the intended route. It has a chat widget and a backend plugin that checks sign-in and forwards to the API.
- **Protection:** by default the API has no authentication, a risk the owner accepted. The optional `secret-header` mode accepts only the backend plugin's shared secret. The [system map](system/system-map.md#read-this-first-access-and-status) has the details.
- **Cost and sync:** 1 org-wide cost cap applies. A twice-daily sync imports changed GitLab Markdown and Confluence pages.

The next block shows what you can do right now.

<div class="rag-status-callout" role="note" aria-label="What you can do right now">
  <div class="rag-status-item">
    <strong>🔎 Ask the docs</strong>
    <span>A chat UI that calls the live <code>/query</code> API and renders answers, numbered citation links and the index age. Follow-up questions continue the same conversation; "New conversation" starts over.</span>
  </div>
  <div class="rag-status-item">
    <strong>🧩 Backstage widget</strong>
    <span>The chat is a Backstage widget, with a Backstage backend plugin in front of the API. Both are packaged for install. Neither has run in a real Backstage host yet.</span>
  </div>
  <div class="rag-status-item">
    <strong>🚩 Report a problem</strong>
    <span>Every answer carries a Trace id (in the reply, not on screen) and a 👍 / 👎 "report a problem" control that records feedback. A 👎 can carry an optional category. A new 👎 sends 1 email to the alarm inbox, with no SMS.</span>
  </div>
  <div class="rag-status-item">
    <strong>💸 Cost controls</strong>
    <span>An org-wide daily question cap and a monthly budget can stop answers. The daily budget only sends an alert. No control stops the cost of the sync (why: [alternatives and cost](system/alternatives-and-cost.md)).</span>
  </div>
</div>

## Live (dev) endpoints

Dev URLs change on each recreate, so none is recorded here. Read them from the stack outputs: `QueryApiEndpoint` (public `/query`) on `RagRetrievalStack`, and the CloudFront URL on `RagDocsStack` (this site).

## How it works

Three groups of people use the system: employees, content owners, and the owner with the deployer. They meet at the corpus, the API and the deployment. [User journeys](system/journeys.md) shows each group in a picture and step by step, and the [AWS picture](system/diagrams.md#the-system-on-aws) shows the services. The [system map](system/system-map.md) splits the system into 2 parts, Ingestion and Answering. The [glossary](glossary.md) defines our terms.

## Status

The domain core holds the interfaces and modules and has no AWS SDK. The implementations live in a separate part, and 1 wiring file connects them. We write the infrastructure as code in AWS CDK (TypeScript) and the ingestion in TypeScript. The 2 stacks run in the dev account, and production is not deployed. [Where it runs](system/system-map.md#where-it-runs), on the system map, is the 1 place that states what runs now and what is open.

## Main architecture decision

The owner chose the architecture, and no measured comparison decided it. The production target is the S3 Vectors engine in the two-stack split. We accepted 3 trade-offs with that choice: there is no reranker in `eu-west-1`, there is no managed agentic multi-hop, and S3 Vectors caps metadata.

Answer generation is 1 `Converse` call over a hybrid search (keyword plus vector) on the S3 Vectors index. The non-answer check and the rewrite of a follow-up question each add a call. When a reranker model is configured, the path can call a reranker in eu-central-1.

| Where it lives | Name |
|---|---|
| Owner choice, no measured comparison | ADR-0017 |
| Accepted trade-offs | [ADR-0017](adr/0017-owner-selects-s3-vectors-two-stack-target.md) |
| Answer path decisions | D-203, D-235 |
| Reranker setting | `rerankerModelArn` |

## Still to prove in the target account

These items are not finished:

- Confluence spaces, permissions and delete behaviour. Attachments are not imported.
- GitLab at company scale: a first import of about 960 projects, through ImportSource and IndexSource.
- The S3 Vectors create, update and delete lifecycle, its pricing, and the Knowledge Base behaviour in that account.
- The metadata file fits the Knowledge Base cap of 1 KB and 35 keys per vector. A metadata file is a small JSON file next to each document that holds its metadata.
- Residency: an `eu.` inference profile routes across EU Regions. Check this if you need strict eu-west-1 residency.
- The real bill, reconciled in Cost Explorer, before the budget is approved.

## Conventions

We deploy to eu-west-1 only, use no OpenSearch, and write CDK and ingestion in TypeScript. Diagrams are Mermaid, and the Markdown docs are the source of truth for architecture.

The `/query` API is a REST API in mode `none` (public) or `secret-header`. It has no IP allowlist and no per-user sign-in, and adding either needs a new ADR.

| Where it lives | Name |
|---|---|
| Mode `none` | ADR-0019, setting `apiProtection: none` |
| Mode `secret-header` | ADR-0020 |
