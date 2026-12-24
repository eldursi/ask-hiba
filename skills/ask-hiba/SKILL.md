---
name: ask-hiba
description: Asks HIBA, which answers from the indexed internal GitLab and Confluence pages, a question and returns a cited answer. Use when the user asks how an internal service, process or runbook works, or where something is documented. Not for public or third-party library docs.
---

# HIBA

HIBA answers questions from indexed internal documentation. Each answer comes with the pages it was built from.

Base URL: the SSM parameter `/ask-hiba/query-api-url` in `eu-west-1` of the AWS account that runs HIBA, read with the AWS CLI credentials of that account (the user's `AWS_PROFILE` or default profile). Its value is the API Gateway URL ending in `/prod/` (`https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/`); HIBA has no custom domain yet. Every question spends 1 of a shared daily allowance, so ask each question once.

## Steps

1. Ask. Send the user's question as written, in 4,000 characters or fewer:

   ```bash
   BASE=$(aws ssm get-parameter --region eu-west-1 \
     --name /ask-hiba/query-api-url --query Parameter.Value --output text)
   BODY=$(python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1]}))' "$QUESTION")
   curl -sS -w '\nHTTP %{http_code}\n' -X POST "${BASE}query" \
     -H 'Content-Type: application/json' \
     ${SESSION_ID:+-H "x-ask-hiba-session-id: $SESSION_ID"} \
     --data "$BODY"
   ```

   If the `aws` command fails (no credentials for that account, expired credentials or AccessDenied), tell the user the skill
   cannot read the HIBA address and show the error; do not guess a URL.

   Done when you have the HTTP status and the JSON body.

2. Read the status. Error bodies carry `error` (a sentence for the user) and `kind`. Done when you have taken the row's action.

   | Status | Meaning | Action |
   | --- | --- | --- |
   | 200 | An answer or a refusal | Go to step 3 |
   | 400 | `text` is missing, empty or over 4,000 characters, or the body is not JSON | Fix the question, then ask again |
   | 403 | The endpoint refused access | Tell the user this skill cannot call it, and stop |
   | 429, `kind` `request/rate-limited` | The service is busy | Wait 5 seconds and ask once more |
   | 429, `kind` `cost/over-cap` or `cost/spend-stop` | Daily question limit reached, or spending stopped | Show the `error` text to the user and stop |
   | 502, 504 | Service error or timeout | Ask once more; if it fails again, show the `error` and the `traceId` |

3. Report. From a 200 body:
   - `refused: false`: give the `answer`, then list each cited page once, as `title` with its `sourceUri` link
     (several citations can point to the same page, and a citation can lack either field). Show the sources even
     when the answer seems obvious.
   - `refused: true`: tell the user the docs do not cover this question, in those words. A refusal is a
     correct result: the docs hold no evidence for an answer. Exception: when `answer` is
     "I can't help with this request.", a safety filter blocked it; say the question is outside what HIBA answers.
   - `index.stale: true` or `index.partial: true`: add 1 line saying the docs index may be out of date or incomplete.
   - Anything you add from your own knowledge goes after the cited answer, under the label "Not from the docs:".

   Done when every cited page in the body appears in your reply, or the refusal is stated.

## Follow-up questions

The body carries a `sessionId`. Keep it for this conversation and send it as `SESSION_ID` with the next question
on the same topic, so the service reads the earlier turns ("which of those...", "and who owns it?"). Start a new
topic without it. A session ends 24 hours after its last question and keeps the last 6 turns by default. If the session has
ended, the service starts a new one and returns a new `sessionId`.

Done when the next question on the same topic carries the latest `sessionId`.

## Feedback

When the user says an answer is wrong or unhelpful, send the `traceId` of that answer with `verdict: "down"`,
a `category` (`not-factually-correct`, `outdated`, `missing-source` or `other`) and the user's reason as `comment`
(2,000 characters or fewer). Category and comment are optional. When the user says an answer helped, send
`verdict: "up"` with no category: a category on `up` gets 400.

```bash
curl -sS -w '\nHTTP %{http_code}\n' -X POST "${BASE}feedback" -H 'Content-Type: application/json' \
  --data '{"traceId":"<traceId>","verdict":"down","category":"outdated","comment":"<what was wrong>"}'
```

Done when the API returns 200 with `{"ok":true}`.
