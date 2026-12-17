# Bruno collection: HIBA query API

This folder holds a Bruno collection of 8 requests that call the HIBA API and check each reply. Bruno is a desktop app and command line tool that sends HTTP requests. The guide for people, with what each request proves and how to read a refusal, is [Call the API by hand](../docs/call-the-api-by-hand.md).

## What is in this folder

| Path | What it holds |
|---|---|
| `rag-system/` | The collection: open this folder in Bruno, or run `bru run --env dev` inside it |
| `rag-system/collection.bru` | The header every request sends, `x-rag-shared-secret: {{sharedSecret}}` |
| `rag-system/environments/dev.bru` | The dev environment. `baseUrl` and `sharedSecret` stay empty in the file |
| `rag-system/environments/template.bru` | The template to copy for another account, such as `prod.bru` |
| `rag-system/*.bru` | 1 file per request, run in `seq` order. The `seq` numbers have no 6 |

## Rules for this folder

- Set `baseUrl` on your own machine to the `QueryApiEndpoint` stack output, with the trailing slash. Do not commit it.
- Do not commit a copied environment such as `prod.bru`.
- Set `sharedSecret` only in the Bruno app, as a secret variable. Do not write its value into any file in this repository.
- Run `Query - grounded question` before the 2 feedback requests: it captures the `traceId` they send.
- A run spends 4 questions of the daily question cap, and `Feedback - thumbs down` sends 1 email to the alarm inbox.

`tests/bruno-collection.test.ts` checks the collection files.
