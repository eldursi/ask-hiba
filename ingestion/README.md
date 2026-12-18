# Source import (`ingestion/`)

The importers copy GitLab Markdown and Confluence page text into the Corpus bucket, and the Knowledge Base's S3 connector indexes them. Bedrock does the chunking and embedding, so this folder does neither. One shared scope run serves every source, and each source adds only its adapter. The code is TypeScript on Node.js.

[ImportSource](../docs/system/importing-and-indexing.md#how-importsource-imports-a-source) runs 1 execution per source on a schedule, and a complete or safe import sends 1 index request to a queue, which starts IndexSource. [Sources and tokens](../docs/sources-and-tokens.md) covers what each source needs.

The layout, the rules, how to add a source, the tests, the front-matter contract and the Lambda environment are in [`AGENTS.md`](AGENTS.md) in this folder. The decision behind the sync is [ADR-0022](../docs/adr/0022-each-source-import-ends-with-a-queued-index-request.md).

Run the tests with `pnpm exec vitest run ingestion`.

All pages: [docs home](../docs/index.md).
