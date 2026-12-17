# Confluence sample pages (dev only)

10 invented Confluence pages for the fictional Meridian company, in 2 spaces (`ENG`, `OPS`). They test how
the Bedrock default parser reads Confluence `export_view` HTML before any real space is synced.

The page bodies are hand-written in the style of `export_view`. They were not captured from a live
Confluence site, so they test our import and Bedrock's parsing, not Confluence's exact output.

## Files

- `pages.json`: the page list (space, id, title, version, date, `deprecated` label) and the Confluence
  feature each page tests.
- `bodies/<id>.html`: the page body, as `body.export_view.value` would hold it.
- `corpus/<SPACE>/<id>.html` and `.html.metadata.json`: the objects a real sync would write for each page.
  They are plain fixtures with no generator: an edit in `bodies/` does not reach `corpus/` by itself.

## Tests

`ingestion/core/metadata-size-budget.test.ts` checks that every metadata file in `corpus/` fits the metadata budget.
`tests/evaluation-set-corpus.test.ts` checks the Confluence cases in `eval/evaluation_set.json` against these pages:
the factual cases `c1` to `c13`, the exact-identifier cases `ce1` to `ce5` and the refusal case `r3`.

## Load into dev

A dev deploy does not load these pages. The CDK seed (`SeedCorpus` in `infra/ingestion-stack.ts`, pinned by `tests/architecture/wiring.architecture.test.ts`) copies only `sample-corpus/`.
Load these pages by hand:

1. Copy them under the Confluence prefix:
   `aws s3 sync sample-confluence/corpus/ s3://<corpus bucket>/confluence/ --region eu-west-1`
2. Start 1 ingestion job on the Confluence data source:
   `aws bedrock-agent start-ingestion-job --knowledge-base-id <kb id> --data-source-id <confluence data source id> --region eu-west-1`

Remove them before you configure a real Confluence space in dev. An import of a configured space removes only
the documents its state file lists, and no state file lists these pages, so an import leaves them in place. The
cleanup of a space that leaves the list deletes everything under its prefix, these pages included, but only
for a space that an import had written. Remove them by hand:
`aws s3 rm s3://<corpus bucket>/confluence/ --recursive --exclude "*" --include "ENG/98*" --include "OPS/99*"`
