# contracts/

This folder holds the values and file formats that more than 1 part of the repository must agree on. The query Lambda (`src/`), the infrastructure code (`infra/`), the ingestion code (`ingestion/`) and the chat plugins (`frontend/`) are built and tested separately, and the layering rule lets `infra/` and `scripts/` import only types from `src/`. So when 2 of them need the same name, key or shape, we put it here once and both sides read it from here.

The folder holds 2 kinds of file. The TypeScript modules are imported at runtime and at synth time. The JSON contracts describe a shape that crosses a boundary, and tests on each side read them.

| File | What it holds | Who reads it |
|---|---|---|
| `query-settings.ts` | Every setting of the query Lambda, 1 row each: the environment name, the context key, the parser and the default | The infrastructure at synth, the query Lambda at cold start |
| `runtime-constants.ts` | Storage keys, log terms, prefixes and timing values | The infrastructure, the ingestion code and the query Lambda |
| `http-headers.ts` | The request header names of the query API | The query Lambda, the API's CORS settings and the tests; the Backstage backend plugin repeats them |
| `ingestion-env.ts` | The environment variable names of the ingestion Lambdas | The infrastructure writes them and the ingestion handlers read them |
| `query-response.contract.json` | The `/query` response and its error kinds | The query Lambda, the chat plugin and their tests |
| `source-record.contract.json` | The source lock and last complete sync items in DynamoDB | The ingestion code, the infrastructure and the query Lambda's freshness check |
| `sync-protocol.contract.json` | The importer call and its answer, the cleanup answer, the acceptance answers, the index request and the IndexSource outcome | The infrastructure and the ingestion code |
| `document-metadata.contract.json` | The metadata file the importer writes next to each document | The ingestion code and the tests |
| `ingestion-state.contract.json` | The state file of 1 project or space | The ingestion code's state tests only: it documents the format rather than joining 2 sides |

`query-settings.test.ts` tests the settings table.

When you add a value that 2 parts share, add it to the file above that fits, or add a new file and a row to this table. Also add the file to `scripts/repo-explorer/map.json`.
