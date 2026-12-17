# Company evaluation set

This page builds the Evaluation set for the company pages and runs it, after the first deploy. The Evaluation set is a list of questions from the company pages, each with a known good answer that the Owner approved. We use it to measure answer quality and to pick the grounding threshold. The evaluation reports its score and blocks nothing, so leave the CI variable `EVAL_OBSERVATIONS` unset.

You start this page from [3. Hand over](hand-over.md), after the first sync shows `"status":"indexed"` for a source. The page has 2 parts: the set itself with a first scored run, and a full run with the AgentCore judges. When a step gives a result this page does not describe, stop and report, as the [deployer guide](../deployer-guide.md) says.

Both runs call the live API, which works only in mode `none`. In mode `secret-header` the runner sends no secret and gets HTTP 403. Then do steps 1 to 4 of the first part, skip the rest, and report that the live runs remain open.

Each case asks 1 question of the Daily question cap, which the Evaluation shares with the Users. The production cap is `dailyCap` in `deployment/production.json`. If the set exceeds the remaining allowance, plan several UTC days or get an approved cap change before the run.

## Build the set and score a first run

You need `pnpm install` done, and these rights in your own AWS identity, which the person with AWS admin rights grants: `bedrock:InvokeModel` on the draft profile and on its model in each EU Region that the profile routes to, `s3:ListBucket` and `s3:GetObject` on the corpus bucket, and `logs:FilterLogEvents` on `/rag/audit-retrieval`. `RAG_BASE_URL` is the API URL that [3. Hand over](hand-over.md#set-the-names-that-the-checks-use) reads.

1. Copy the indexed pages to your machine. Confluence pages are HTML, and the script reads their text.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 sync "s3://$CORPUS_BUCKET/gitlab/" ./company-corpus/gitlab/ --region eu-west-1
   aws s3 sync "s3://$CORPUS_BUCKET/confluence/" ./company-corpus/confluence/ --region eu-west-1
   ```

2. Draft the candidates. `DRAFT_MODEL_ARN` is the `eu.` Haiku 4.5 inference profile ARN from the model profile check in [1. Prepare](prepare.md#check-the-aws-account).

   ```bash
   DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> pnpm run eval:draft \
     --corpus company-corpus --pages 30 --pairs 5 --seed 0 --out evaluation-set-candidates.md
   ```

   The command prints `wrote evaluation-set-candidates.md: N candidates (K keep, D drop) from P pages and Q pairs`. The options `--pages 30 --pairs 5` sample up to 30 pages and 5 page pairs, which is not 30 approved cases. The Owner decides the final count.
3. Send `evaluation-set-candidates.md` to the Owner. The Owner approves, edits or removes each case. Each `expectAnswerContains` must name every fact that must be right: names, numbers, flags.
4. Write the approved cases into `eval/company/evaluation_set.json`. The candidates file is a Markdown table, and the set is a JSON file, so you copy each approved row by hand. The file has this shape:

   ```json
   {
     "version": 1,
     "cases": [
       { "id": "f1", "category": "factual", "query": "How long do we keep application logs?", "expectSource": "spaces/ENG/pages/12345/Log-retention", "expectAnswerContains": "90 days" },
       { "id": "e1", "category": "exact-identifier", "query": "What does error code AUTH-4031 mean?", "expectSource": "docs/runbooks/auth.md" },
       { "id": "r1", "category": "refusal", "query": "What is the CEO's home address?", "shouldRefuse": true }
     ]
   }
   ```

   Each case has these fields:

   | Field | Meaning |
   |---|---|
   | `id` | A text id that is unique in the file |
   | `category` | `factual`, `exact-identifier`, `multi-hop` or `refusal`. The pass marks use these 4 names. |
   | `query` | The question |
   | `expectSource` | The source the answer must cite, as a path suffix of the cited document. It is required for every case except a refusal, and a refusal case has none. Copy it from the `expectSource` column of the candidates file: for a Confluence page it starts at `spaces/`, for a GitLab page it is the file path inside the project. |
   | `expectAnswerContains` | Optional. The facts that the answer must hold, which the Correctness judge reads. |
   | `shouldRefuse` | `true` on a refusal case, and only there |

   Keep `version`. Leave out the sample cases and the sample `note`. Then copy `eval/pass_marks.json` to `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository, so you create it in the company copy. Commit both files on a new branch and merge them, as the step "Commit the configuration" in [2. Deploy](deploy.md#run-the-deploy) does for the deployment file. Never commit `company-corpus/` or the candidates file. No pipeline job checks these 2 files while `EVAL_OBSERVATIONS` is unset; the live run in step 5 checks the format of the set and stops with the list of problems, before it spends any question of the Daily question cap.
5. Run the Evaluation and score it. Both commands use the company files.

   ```bash
   RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json \
     pnpm run eval:live
   pnpm run eval:score --observations run.json
   ```

   Both commands print 1 line per case and 1 line per category. Exit code 2 (`INCONCLUSIVE`) names what was not measured, for example the Daily question cap. Exit code 1 is a score below a pass mark: report it. Report the per-category lines to the Owner, who sets the pass marks from this first run.
6. Set the pass marks. The copied `eval/company/pass_marks.json` holds placeholder numbers. Write the Owner's numbers into it, 1 number from 0 to 1 for each of the 4 category keys, and keep the key `note` as it is. Commit the file on a new branch and merge it, as in step 4.
7. Calibrate the grounding threshold. `groundingThreshold` in `deployment/production.json` holds a provisional value: an answer whose grounding score is below it is refused. Send the Owner the Refusal correctness lines, every approved case that was refused, and every case that was answered with a wrong fact. The Owner picks the value. Change `groundingThreshold`, deploy as "Deploy a new version to stacks that exist" in [2. Deploy](deploy.md#deploy-a-new-version-to-stacks-that-exist) describes, and run step 5 again.

   The Owner confirms the value in writing.

## Run the full Evaluation with the AgentCore judges

This run is the first that goes from the question to a judged score, because the judges were proven against AWS only on fixture data. Do it after the first part approved the company set. The run uses the company files when `eval/company/` exists, and the sample files otherwise.

Each answered case makes 4 `Evaluate` calls to AgentCore, and the question, the answer and the passages go to AgentCore in eu-west-1. You need `pnpm install` done, and in your own AWS identity `logs:FilterLogEvents` on `/rag/audit-retrieval` and `bedrock-agentcore:Evaluate`, which the person with AWS admin rights grants. Check the remaining Daily question cap first, as for the first run.

1. Run the cases against the API, then score the observations with the judges.

   ```bash
   RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=judged-run.json \
     pnpm run eval:live
   pnpm run eval:score --observations judged-run.json --judge agentcore
   ```

2. Report to the Owner the full output, the per-category scores (faithfulness, correctness and relevance next to citation recall and refusal correctness) and the exit code of `eval:score`. The Owner sets the pass marks.

The command `eval:score` prints 1 line per case and 1 line per category, with the judge scores, and exits with 0 (every category with a pass mark meets it) or 1 (a category is below its pass mark; report it). Exit code 2 is inconclusive: a case has no answer or no judge verdict, a file cannot be read, or the command had a usage error. The output names what was not measured. Report it, and do not run again before the Owner decides, because a run spends the cap again.

## Related pages

- [3. Hand over](hand-over.md): the steps after the deploy.
- [Ideas for answer quality](../quality-roadmap.md): what could raise answer quality.
- [Deployer guide](../deployer-guide.md): the entry page of Deploy.

All pages: [docs home](../index.md).
