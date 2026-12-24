# Sync reference

A sync copies the changed documents of each configured source into S3 and indexes them. The parts of the sync and its schedules come first, then stages 1 to 4 of the 8-stage RAG pipeline (ingestion to index).

[Sync machines](sync-machines.md) holds the states of the 2 state machines, and [Sync lock, state file and limits](sync-lock-state-and-limits.md) holds the lock, the state file of a scope and the limits. The [Question path reference](question-path-reference.md#stages-5-to-8-of-the-rag-pipeline) holds stages 5 to 8.

## The parts of the sync

The [Sync view](repo-explorer.html#sync) of the repo explorer steps through a sync.

A sync has these parts:

- ImportSource is the AWS Step Functions state machine, the AWS service that runs workflows as a set of states, that copies the changed documents of one source into S3. It has 15 states. For each project or space it starts a child execution, which runs a child state machine with 5 states; the ImportSource run that starts the children is the parent execution.
- IndexSource is the state machine that indexes one source in the Knowledge Base and records its last complete sync. It has 10 states.
- The Source lock is one item per source in `FreshnessTable`, the DynamoDB table of the system. It names its owner, and only the owner writes the documents of the source or indexes them.
- An index request is the message, in Amazon SQS (the AWS message queue service), that ImportSource sends after a usable import, an import that finished without an unsafe result and without deferred cleanup. It has 5 keys.

| Part | Exact name |
|---|---|
| ImportSource in the console | `AskHibaIngestionStack-import-source` |
| IndexSource in the console | `AskHibaIngestionStack-index-source` |
| Key of the Source lock | `lock#<source>` |
| Owner of the lock during an import | `import#<execution name>` |
| Owner of the lock during indexing | `index#<run name>` |
| Keys of an index request | `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial` |
| Settings that configure the sources | `gitlabProjects`, `confluenceSpaces` |

### The sync machines and the importers

Each source has its own schedule, ImportSource execution, importer and cleanup Lambda, and each importer has its own reserved concurrency (a fixed number of runs that AWS keeps for that Lambda), set per source. The queue, the acceptance Lambda, IndexSource and the Knowledge Base are shared. The importers, the cleanup Lambdas and the Knowledge Base always exist.

??? example "The sync machines and the importers"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph TD
        subgraph lg["Source gitlab"]
            SCHG["EventBridge Scheduler - Schedule-gitlab, 03:00 and 12:00 UTC"]
            SFG["Step Functions ImportSource - execution for gitlab, 1 child per project, timeout"]
            LGL["Lambdas - GitLab importer and GitLab cleanup, 15 min each"]
        end
        subgraph lc["Source confluence"]
            SCHC["EventBridge Scheduler - Schedule-confluence, 03:00 and 12:00 UTC"]
            SFC["Step Functions ImportSource - execution for confluence, 1 child per space, timeout"]
            LCF["Lambdas - Confluence importer and Confluence cleanup, 15 min each"]
        end
        ACC["Lambda - acceptance, actions acquireImport and acceptIndexRequest, 30 s"]
        Q["SQS index request queue - SendIndexRequest of each ImportSource, DLQ after 5 receives"]
        CONS["Lambda consumer - batch 1, starts IndexSource run source-import id"]
        SFI["Step Functions IndexSource - 1 run per index request, timeout"]
        FIN["Lambda FinaliseResult - commit or release, 30 s"]
        KB["Bedrock Knowledge Base - 1 data source per prefix"]
        DDB["DynamoDB FreshnessTable - Source lock and last complete sync"]
        SNS["SNS OpsAlerts - 1 email per failed run"]

        SCHG -->|"start"| SFG
        SCHC -->|"start"| SFC
        SFG -->|"CallImporter,<br/>cleanup"| LGL
        SFC -->|"CallImporter,<br/>cleanup"| LCF
        SFG -->|"AcquireSourceLock"| ACC
        SFC --> ACC
        SFG --> Q
        SFC --> Q
        Q --> CONS -->|"start run"| SFI
        SFI -->|"AcceptIndexRequest"| ACC
        SFI -->|"StartIngestionJob,<br/>poll"| KB
        SFI -->|"FinaliseResult"| FIN
        SFG -->|"MarkLockDraining,<br/>ReleaseSourceLock"| DDB
        SFC --> DDB
        ACC -->|"lock writes"| DDB
        SFI -->|"SaveJobIdOnLock"| DDB
        FIN -->|"commit or release"| DDB
        SFG -.->|"import failed"| SNS
        SFC -.-> SNS
        SFI -.->|"index failed"| SNS
    ```

### What the importers and the Knowledge Base use

??? example "What the importers and the Knowledge Base use"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    graph LR
        subgraph ing["AskHibaIngestionStack - owns the Corpus"]
            direction LR
            BUCK["S3 corpus bucket - gitlab/, confluence/ indexed, ingestion-state/ 1 state file per project or space, not indexed - versioned, old versions expire"]
            FRESH["DynamoDB FreshnessTable - Source lock and source records, Spend stop, counters"]
            VB["S3 vector bucket and index - float32, 1024 dims, cosine, full-text search on AMAZON_BEDROCK_TEXT"]
            TSC["AwsCustomResource TextSearchConfig - UpdateMetadataConfiguration"]
            KB["Bedrock Knowledge Base - VECTOR on S3_VECTORS, one data source per prefix, embedding model from embeddingModelArn"]
            LGL["Lambda - GitLab importer and cleanup, scope run plus GitLab adapter, 15 min"]
            LCF["Lambda - Confluence importer and cleanup, scope run plus Confluence adapter, 15 min"]
            GLT["Secrets Manager GitlabToken - read_api token, filled by hand"]
            CFT["Secrets Manager ConfluenceToken - email and token JSON, filled by hand"]
        end

        TSC -->|"turns on<br/>full-text search"| VB
        LGL -->|"changed bodies, metadata files,<br/>1 state file per project"| BUCK
        LCF -->|"1 state file per space"| BUCK
        LGL -.->|"reads the Source lock"| FRESH
        LCF -.-> FRESH
        KB --> VB
        KB --> BUCK
        LGL -.->|"read token"| GLT
        LCF -.->|"read token"| CFT
    ```

## Schedules

Each source has its own EventBridge Scheduler schedule, which starts 1 ImportSource execution at 03:00 and 12:00 UTC. The schedules are disabled until a context setting turns them on.

When a schedule cannot start the machine, [the schedule failure case](failure-modes-document-path.md#d11-the-schedule-cannot-start-importsource) gives the retries.

| Item | Exact name or value |
|---|---|
| Input of the execution | `{"source":"<name>"}` |
| State of the schedules until turned on | `DISABLED` |
| Setting that turns them on | `syncSchedulesEnabled` (true) |
| Dead-letter queue of the schedules | `ScheduleDlq` |

## Stages 1 to 4 of the RAG pipeline

<a id="stage-1-ingestion-ours-typescript"></a>

### Stage 1: Ingestion

Every source runs on 1 shared scope run. A scope is 1 GitLab project or 1 Confluence space, and the scope run is the loop that imports 1 scope.

Each source is an adapter, the source-specific code that the scope run calls through 2 operations, listing and reading. The machines that run the loop are in [Sync machines, state by state](sync-machines.md#sync-machines-state-by-state).

We index only content that every employee can read ([the ADR on employee-readable content](../adr/0010-the-corpus-holds-only-content-that-every-employee-can-read.md)), and there is no document-level access control.

Every importer is closed by default: with no configured projects or spaces, the Lambda refuses each invocation, and the sync machines do not exist. The seed corpus loads only in dev, and only while no GitLab project is configured. Production needs at least 1 configured source and refuses a configuration with none.

The scope run keeps these rules:

- The importer normalises the text (line endings and trailing whitespace), hashes it and writes only changed bytes, so the Knowledge Base never embeds unchanged bytes again.
- A key that a finished inventory does not list loses its object and its metadata file, body first. After a GitLab compare, a key goes only on an explicit removal.
- The data source deletes the vectors of a removed object (`dataDeletionPolicy: 'DELETE'`).
- A project or space that the source cannot list ends its call `failed` with `ListingUnavailable` before any removal, so a source outage never deletes the corpus. A state file that does not parse also stops the call (`StateCorruptError`).
- GitLab compares each project's default branch and HEAD SHA with the stored cursor (`repository/compare?straight=true`), fetches only the paths that the compare reports, and walks the tree only when it must. When the HEAD SHA matches the cursor, no compare runs and the project takes 2 source calls, the project and branch lookups.
- Confluence lists pages without bodies and fetches only pages whose version, title or `deprecated` label changed, and also lists the pages that carry the deprecated label. The parent id is not a change token.
- The importer holds back a document with a body that is not UTF-8, or a metadata file that is malformed or over the budget ([stage 4](#stage-4-index)). It keeps any stored older version, marks it `deprecated: true` and writes one log line (`ASK_HIBA_INGEST_HELD_BACK`). A held-back document makes `partial` true but does not make the import incomplete. The retry rules are in [Failures and held-back documents](sync-lock-state-and-limits.md#failures-and-held-back-documents).

Next to each document body, the importer writes a metadata file (`<object-key>.metadata.json`), which holds the Bedrock `metadataAttributes` envelope. 2 of its keys matter later: `deprecated` is on every indexed document, so the retriever's filter on it is safe, and `modified_at` (epoch seconds) is the freshness signal.

The bytes use sorted keys and fixed separators, so identical metadata always gives identical bytes and the hash stays stable. The GitLab importer keeps identifier metadata from the front matter for evaluation drafting.

The Corpus bucket has 3 prefixes, and each importer touches only its own prefix and its own state folder:

| Prefix | Contents | Indexed? |
|---|---|---|
| `gitlab/` | Imported Markdown and metadata files | Yes |
| `confluence/` | Rendered page HTML (`.html`) and metadata files | Yes |
| `ingestion-state/<source>/` | 1 state file per project or space: `<URL-encoded scope>.json` | No |

### Stage 2: Chunking

Bedrock does the chunking, and we configure it, so the repository has no chunking code. Each Knowledge Base data source uses semantic chunking (`SEMANTIC`), with the settings recorded in [the chunking decision](../adr/0021-both-knowledge-base-data-sources-use-semantic-chunking.md), and semantic chunking has no overlap setting. Chunking cannot change in place: a change recreates the data source and re-indexes its prefix.

### Stage 3: Embedding

The embedding model is configuration, with no default in the code. The context setting `embeddingModelArn` sets it ([configuration reference](../deploy/configuration-reference.md)). Both `cdk.json` and `deployment/production.json` set Amazon Titan Text Embeddings V2, with 1024 dimensions. The model cannot change in place: a new model replaces the Knowledge Base and needs a full ingestion job.

Bedrock calls the model under the Knowledge Base service role, which can invoke only that model ARN (`bedrock:InvokeModel`). The query Lambda embeds only the question, with the same model, which it reads from the environment variable `EMBEDDING_MODEL_ARN`.

<a id="stage-4-vector-store"></a>

### Stage 4: Index

The index lives in Amazon S3 Vectors, declared natively: a vector bucket and an index (`float32`, dimension 1024, `cosine`) attach to a classic `VECTOR` Knowledge Base.

A Bedrock Knowledge Base on S3 Vectors allows 1 KB of custom metadata and 35 keys per vector. A metadata file with too many keys fails that document, while a file over 1 KB is skipped with no failure count.

Therefore the importer holds back a document whose metadata file is over 921 bytes or is not valid JSON, so the byte limit always applies before the 35-key limit.

For a Confluence page, the importer first replaces a long address with the short address of the page (`/pages/viewpage.action?pageId=<id>`). Only when the metadata is still over the size limit does it remove characters from the end of the title one at a time and end the title with `…`, so a long title does not hold the page back.

The Knowledge Base writes the chunk body and its own metadata into every vector, and the index declares both of these keys (`AMAZON_BEDROCK_TEXT` and `AMAZON_BEDROCK_METADATA`), plus `url`, `title` and `commit`, as non-filterable (`nonFilterableMetadataKeys`). Without them the Knowledge Base rejects the chunks. This list is fixed when the index is created, and a change replaces the index.

We also make the chunk text full-text (BM25) searchable with the default analyzer, which adds no index and no re-embedding. A custom resource (`TextSearchConfig`, which calls `UpdateMetadataConfiguration` on `AMAZON_BEDROCK_TEXT`) sets this, because, as a code comment in the construct records, the native CloudFormation property fails in eu-west-1 with a 403.

Hybrid search needs an `ENHANCED` index, and the production deploy review (`pnpm run deploy:review`) refuses any other mode. A `CLASSIC` index changes in place with `aws s3vectors update-index-mode --region eu-west-1 --index-arn "$INDEX_ARN" --index-mode ENHANCED`. A CLI too old to have that command answers `invalid choice`; CI pins 2.44.5.

A classic S3 data source accepts 1 inclusion prefix only, so we use 1 data source per prefix. The Knowledge Base sends its per-document ingestion results to CloudWatch Logs, and a metric filter on the failed count (`number_of_resources_failed`) raises an alarm, which catches a job that ends `COMPLETE` while some documents failed to embed.
