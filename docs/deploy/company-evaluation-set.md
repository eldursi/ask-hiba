# Build the company evaluation set

In order to measure answer quality and to pick the grounding threshold, the score below which we refuse an answer, we build an Evaluation set for the company pages and run it after the first deploy. The Evaluation set is a list of questions from the company pages, each with a known good answer that a person approved. We build it once the first sync in [3. Verify and go live](hand-over.md) shows `"status":"indexed"` for a source. The Evaluation reports its score and blocks nothing, so leave the CI variable `EVAL_OBSERVATIONS` unset.

We first build the set and score a first run, and then run the full Evaluation with the AgentCore Eval judges (scoring faithfulness, correctness and relevance). When a step gives a result that is not described here, stop and report, as the [deployment guide](../deployer-guide.md) says.

Both runs call the live API through the `eval:live` command, which works only when the API protection mode is `none`. In the other mode, `secret-header`, `eval:live` sends no secret and gets HTTP 403. In that case do steps 1 to 4 of "Build the set and score a first run", skip steps 5 to 7 and the full Evaluation, and report the live runs as outstanding.

Each case asks 1 question of the Daily question cap, which the Evaluation shares with the Users, so check the remaining allowance before a run. The production cap is `dailyCap` in `deployment/production.json`, and the default is set in the [configuration reference](configuration-reference.md). If the set exceeds the remaining allowance, plan several UTC days or get an approved cap change before the run.

## Build the set and score a first run

You need `pnpm install` done, and the person with AWS admin rights grants your own AWS identity these rights:

| Right | Resource |
|---|---|
| `bedrock:InvokeModel` | the Haiku 4.5 inference profile that drafts the candidates (see step 2), and its model in each EU Region that the profile routes to |
| `s3:ListBucket` and `s3:GetObject` | the corpus bucket |
| `logs:FilterLogEvents` | `/rag/audit-retrieval` |

`RAG_BASE_URL` is the API URL that [3. Verify and go live](hand-over.md#set-the-names-that-the-checks-use) reads.

1. Copy the indexed pages to your machine. Confluence pages are HTML, and the `eval:draft` command in step 2 reads their text.

   ```bash
   CORPUS_BUCKET=$(aws cloudformation describe-stack-resources --region eu-west-1 --stack-name RagIngestionStack \
     --query "StackResources[?ResourceType=='AWS::S3::Bucket' && contains(LogicalResourceId,'CorpusBucket')].PhysicalResourceId" --output text)
   aws s3 sync "s3://$CORPUS_BUCKET/gitlab/" ./company-corpus/gitlab/ --region eu-west-1
   aws s3 sync "s3://$CORPUS_BUCKET/confluence/" ./company-corpus/confluence/ --region eu-west-1
   ```

2. In order to get questions to approve, we have a model draft candidate cases from the indexed pages. A candidate is a proposed Evaluation case with a question and an expected source. `DRAFT_MODEL_ARN` is the ARN of the `eu.` Haiku 4.5 inference profile, which is the model that writes the candidates, from the model profile check in [1. Prepare](prepare.md#check-the-aws-account).

   ```bash
   DRAFT_MODEL_ARN=<eu. Haiku inference profile ARN> pnpm run eval:draft \
     --corpus company-corpus --pages 30 --pairs 5 --seed 0 --out evaluation-set-candidates.md
   ```

   The command prints `wrote evaluation-set-candidates.md: N candidates (K keep, D drop) from P pages and Q pairs`, where K is the number of candidates with the verdict `keep` and D the number with the verdict `drop`. The candidates file lists the keeps first and the drops last. The options `--pages 30 --pairs 5` sample up to 30 pages and 5 page pairs, which is not 30 approved cases. You decide the final count.
3. Review `evaluation-set-candidates.md` and approve, edit or remove each case. If an agent drafted the candidates, a person must review and approve each case before proceeding. Each `expectAnswerContains` must name every fact that must be right: names, numbers, flags.
4. Write the approved cases into `eval/company/evaluation_set.json`, copying each approved row from the Markdown candidates table into JSON:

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

   ??? note "Evaluation case field reference"

       | Field | Meaning |
       |---|---|
       | `id` | A text id that is unique in the file |
       | `category` | `factual`, `exact-identifier`, `multi-hop` or `refusal`. The pass marks use these 4 names. |
       | `query` | The question |
       | `expectSource` | The source the answer must cite, as a path suffix of the cited document (required except on a refusal case). Copy from the candidates file: Confluence starts at `spaces/`, GitLab is the file path inside the project. |
       | `expectAnswerContains` | Optional. Facts that the answer must hold, read by the Correctness Eval judge. |
       | `shouldRefuse` | `true` on a refusal case, and only there |

   Keep `version`, and leave out the sample cases and the sample `note` of the sample evaluation set in the repository.

   Then copy `eval/pass_marks.json` to `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository, so you create it in your company copy of the repository.

   Commit both files on a new branch and merge them, as step 2 of [Run the deploy](deploy.md#run-the-deploy) does for the deployment file, and never commit `company-corpus/` or the candidates file.

   No pipeline job checks these 2 files while `EVAL_OBSERVATIONS` is unset; the live run in step 5 checks the format of the set and stops with the list of problems, before it spends any question of the Daily question cap.
5. Run the Evaluation and score it. Both commands use the company files.

   ```bash
   RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=run.json \
     pnpm run eval:live
   pnpm run eval:score --observations run.json
   ```

   Both commands print 1 line per case and 1 line per category. Exit code 2 (`INCONCLUSIVE`) names what was not measured, for example the Daily question cap. Exit code 1 is a score below a pass mark: record it. Review the per-category lines to set the pass marks from this first run (if an agent ran the commands, present the per-category lines so a person sets the pass marks).
6. Set the pass marks. The copied `eval/company/pass_marks.json` holds placeholder numbers. Write the approved numbers into it (a person decides these values, not an agent), 1 number from 0 to 1 for each of the 4 category keys, and keep the key `note` as it is. Commit the file on a new branch and merge it, as in step 4.
7. Calibrate the grounding threshold. `groundingThreshold` in `deployment/production.json` holds a starting value: an answer whose grounding score is below it is refused. Review the Refusal correctness lines, every approved case that was refused, and every case that was answered with a wrong fact, and pick the threshold value (if an agent ran the evaluation, present those lines so a person picks the value). Change `groundingThreshold` in `deployment/production.json`, deploy it as described in "Deploy a new version to stacks that exist" in [2. Deploy](deploy.md#deploy-a-new-version-to-stacks-that-exist), and then run step 5 again.

   Record the chosen value in writing.

## Run the full Evaluation with the AgentCore Eval judges

In order to score each answer with the AgentCore Eval judges, we run the cases against the API and send each answer to AgentCore. We have run the Eval judges against AWS only on fixture data. Do this run after a person has approved the company set in "Build the set and score a first run". It is the first run that goes from the question to a judged score. The run uses the company files when `eval/company/` exists, and the sample files otherwise.

Each answered case makes 4 `Evaluate` calls to AgentCore, and the question, the answer and the passages go to AgentCore in eu-west-1. You need `pnpm install` done, and in your own AWS identity `logs:FilterLogEvents` on `/rag/audit-retrieval` and `bedrock-agentcore:Evaluate`, which the person with AWS admin rights grants. Check the remaining Daily question cap first, as for the first run.

1. Run the cases against the API, then score the observations with the Eval judges.

   ```bash
   RAG_BASE_URL="$RAG_BASE_URL" RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval EVAL_OBSERVATIONS_OUT=judged-run.json \
     pnpm run eval:live
   pnpm run eval:score --observations judged-run.json --judge agentcore
   ```

2. Read the result of `eval:score` from its exit code. The command prints 1 line per case and 1 line per category, with the Eval judge scores. It exits with 0 when every category with a pass mark meets it, and with 1 when a category is below its pass mark, which you record. Exit code 2 means the run is inconclusive: a case has no answer or no Eval judge verdict, a file cannot be read, or the command had a usage error, and the output names what was not measured. Do not re-run without a person's decision, because a run spends the cap again.

3. Review and record the full output, the per-category scores and the exit code of `eval:score` (if an agent ran the commands, present them to a person). The scores are these 5 measures:

   - Faithfulness, an Eval judge score.
   - Correctness, an Eval judge score.
   - Relevance, an Eval judge score.
   - Citation recall, which the scorer computes.
   - Refusal correctness, which the scorer computes.

   A person decides the pass marks for the Eval judge scores. Add them to the company pass marks file under the key `judge`, with a number for each of `faithfulness`, `correctness` and `relevance` that has a pass mark. The copied file has no `judge` entry.
