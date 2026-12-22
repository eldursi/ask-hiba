# Overview illustrations

These illustrations explain 3 concepts in HIBA. They use hand-drawn scenes with the Xiaohei character and English annotations.

## Keep the Corpus current

The importer replaces changed pages and removes deleted pages from the Corpus bucket. Removed passages stop appearing in the index after an Ingestion job of that Source ends `COMPLETE`.

![Xiaohei replaces a changed page in the Corpus and removes a deleted page](01-keep-corpus-current.png)

## Retrieve passages and cite them

The answer path retrieves relevant passages from the index and uses them to compose an Answer with citations. This image works as a standalone introduction.

![Xiaohei retrieves numbered passage cards from the index for an answer with citations](02-retrieve-and-cite.png)

## Check grounding

The Answer policy checks the Draft against the Question and Sources before returning an Answer or Refusal. Grounding checks support and relevance; it does not guarantee correctness. This image adds detail to the answer path.

![Xiaohei compares the Question, Sources and Draft under a magnifying glass before an Answer or Refusal](03-grounding-check.png)

The [AWS architecture](../../docs/system/architecture.md) page explains the steps, controls and current status. The Code path map tab of the [repo explorer](../../docs/system/repo-explorer.html#code-path-map) shows the question, sync, operations and feedback paths with code citations. Open that HTML file in a browser from a local clone.
