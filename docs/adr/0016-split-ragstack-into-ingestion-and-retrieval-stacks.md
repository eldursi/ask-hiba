# ADR-0016 - 2 stacks, ingestion and retrieval; Step Functions owns the sync

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** `infra/app.ts` builds 2 stacks, `RagIngestionStack` (builds the index) and `RagRetrievalStack` (serves questions), with a 1-way dependency from retrieval to ingestion, and the sync runs as Standard Step Functions workflows.
- **Decided by:** owner

## Context

A CDK stack is 1 unit of deployment: CloudFormation deploys, changes and removes its resources together.

The index changes often: the importers run on a schedule and every run can change the corpus and the Knowledge Base. Serving questions, on the other hand, must stay stable. If both lived in 1 stack, each change to the importers or the Knowledge Base would deploy together with the API and the query Lambda, and removing one part would remove the other with it.

A sync also has a time limit to respect. An ingestion job is the Knowledge Base's run that indexes new or changed documents, and it can run longer than 5 minutes. In addition, a Knowledge Base accepts 1 job at a time, so parallel `StartIngestionJob` calls return `ConflictException`.

## Decision

We build 2 stacks with a 1-way dependency from retrieval to ingestion. The optional docs stack is built only when the CDK context asks for it.

The ingestion stack builds the index. It holds:

- the corpus bucket and the topic that carries operational alerts;
- the system state table, which stores ownership, freshness, the Spend stop and the counters;
- the S3 vector bucket and index, and 1 classic Knowledge Base with 1 data source per indexed prefix, `gitlab/` and `confluence/`;
- the GitLab and Confluence importers and their token secrets;
- 2 Standard Step Functions state machines, created only when at least 1 source is configured.

The first state machine imports a source. It runs 1 execution per source on a schedule, at 03:00 and 12:00 UTC. The schedules are disabled unless the context `syncSchedulesEnabled` is true. The second state machine indexes a source. It runs once for each index request from SQS, and the Knowledge Base runs 1 job at a time.

The retrieval stack serves questions. It holds:

- the REST API, which has no resource policy, and the query Lambda with its guardrails;
- the conversation table, the feedback table and the audit log group;
- the budgets, the Budget watcher and the thumbs-down email, which an EventBridge Pipe sends from the feedback table stream to the alerts topic;
- the observability alarms.

The retrieval stack reads the ingestion stack's identifiers across stacks: the tables, the source list, the topic, the vector index ARN and the embedding model ARN. It does not receive the Knowledge Base id.

The system state table lives in the ingestion stack, and the retrieval stack reads its name and ARN. The query Lambda and the Budget watcher each get only their own keys. The thumbs-down email Pipe reads no key there.

The sync workflows are Standard, not Express. Express stops after 5 minutes, and an ingestion job can run longer. Ingestion jobs never run in parallel on 1 Knowledge Base.

We considered putting the Knowledge Base in the retrieval stack. We did not choose it because ingestion would then depend on serving. We considered a third data stack. We did not choose it because it is not needed yet. We considered a single stack. We did not choose it because it ties the deployment of the index to the deployment of serving.

## Consequences

- Each stack has its own deployment scope: a change to the importers deploys without the API.
- The retrieval stack depends on the ingestion stack, so the ingestion stack deploys first and cannot be removed while retrieval exists.
- The retrieval stack reads identifiers across stacks, so a change to an exported identifier in ingestion affects retrieval.
- Standard workflows have no 5-minute limit, so an ingestion job can run longer, within the 24-hour `IndexSource` timeout.
- We revisit this decision if a third data stack becomes necessary.

### Where it lives

| What | Where |
| --- | --- |
| Stack wiring | `infra/app.ts`: `RagIngestionStack`, `RagRetrievalStack`; dependency `RagRetrievalStack` → `RagIngestionStack` |
| Docs stack switch | `RagDocsStack` needs `--context docsStack=true` |
| Ingestion stack | `infra/ingestion-stack.ts` |
| Retrieval stack | `infra/retrieval-stack.ts` |
| Alerts topic | `OpsAlerts` |
| System state table | SystemStateTable (CDK id `FreshnessTable`), ADR-0024 |
| Data sources per prefix | ADR-0017, ADR-0021 |
| State machines | ImportSource, IndexSource; ADR-0022 |
| API without resource policy | ADR-0019 |
| Budget watcher | ADR-0007 |
| Thumbs-down email Pipe | [D-270](../decision-log.md#d-270) |
| Knowledge Base id is not passed | D-254 |
