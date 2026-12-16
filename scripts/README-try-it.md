# Try it yourself: `scripts/try-it.sh`

`try-it.sh` is a wizard: a script that walks you through a test, 1 step at a time. It tests HIBA in the shared dev AWS account, Region `eu-west-1`.

Each step first says in 1 sentence what it will do. Then it runs, shows the important lines and says PASS or FAIL with the reason. At the end it prints a summary table and the number of questions it spent.

## Before you start

- Sign in to the dev account with the AWS CLI.
- Set `EXPECTED_ACCOUNT_ID` to the 12-digit dev account id. The wizard stops at once if you are signed in to another account.
- You need `aws`, `curl` and `python3`. Stage 6 also needs the Bruno command line tool, `bru`.

## How to run it

From the repo root:

```bash
AWS_PROFILE=<your dev profile> EXPECTED_ACCOUNT_ID=<dev account id> ./scripts/try-it.sh
```

The wizard waits for Enter after each stage. Stop at any time with Ctrl-C.

To run it without stops, add `--yes`. It then uses the suggested questions and answers No to the optional sync stage.

## Questions cost money

Each call to `POST /query` that passes the cost guard is 1 question, and the whole organisation shares a daily cap (`DAILY_CAP` on the query Lambda; the dev default is `DEFAULT_DAILY_CAP` in `contracts/query-settings.ts`). Stage 1 reads the cap from the deployed query Lambda and shows it. After the cap, the API answers 429 until midnight UTC.

A normal run spends 8 questions: 4 in stages 2 to 4 and 4 in the Bruno run.

## What each PASS means

| Stage | What it does | PASS means |
| --- | --- | --- |
| 1 | Checks who you are signed in as and finds the API address (the `QueryApiEndpoint` output of `RagRetrievalStack`). | You are in account `EXPECTED_ACCOUNT_ID`, and the API address exists. |
| 2 | Asks a question about the docs. You can type your own. | HTTP 200, the API answered (`refused: false`) and cited at least 1 document. It also shows `index.stale`: `true` means the docs have not been refreshed for a while. |
| 3 | Asks "What is the capital of France?". The docs cannot answer this. | HTTP 200, `refused: true` and 0 citations. A refusal is the safe result when the docs do not hold the answer. |
| 4 | Sends 1 question twice. It reads the daily counter in the system state table after each call. | Both calls got HTTP 200, and the counter moved the way the code says. The API does not remove duplicates: each call spends 1 question, even for the same question. |
| 5 | Reads the audit log (`/rag/audit-retrieval`, the record kept of every question) for the questions of stages 2 and 3. | Both records exist. It shows each record's `traceId`, `citedUris` and a short summary of `retrievedSources` (the passages the search found). |
| 6 | Runs the Bruno collection (`bru run --env dev`, see `bruno/README.md`). | All requests passed. The run spends 4 questions. |
| 7 | Lists every alarm whose name starts with `Rag`, with its state. | The alarms exist. The table shows which alarms fire (`ALARM`). `docs/RUNBOOK.md` says what each alarm means. |
| 8 | Optional, asks y/N first. Starts 1 ImportSource run for GitLab (the sync that copies the docs into S3; it then sends an index request, and IndexSource indexes them) and checks it every 10 seconds for up to 3 minutes. With the source mock it ends in time. With a real source, a FAIL that says it is still running is expected. | ImportSource ended `SUCCEEDED`. The wizard prints the list of states the run went through. On a failure it also prints the error. |

## Changes it makes

Stages 1 to 7 only read from AWS, apart from the questions they spend and stage 6: the Bruno collection writes 2 feedback items, and its thumbs-down request sends 1 email. Stage 8 starts 1 ImportSource run for GitLab, and its index request starts 1 IndexSource run, `gitlab-<run name>`. The wizard never prints a secret.

All pages: the documentation home is `docs/index.md`.
