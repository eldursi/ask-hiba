# Presenter Q&A reference

Likely questions from 5 groups of the audience, with a short answer, the evidence behind it and a status.
Use it during the questions after "Any questions?". A slide is named by its title, because slide numbers change.

- **Status** means: **decided** (a recorded decision, with its basis); **measured** (a comparison was run);
  **open** (a decision or a test is still needed; the answer says what would close it).
- Register IDs (SEC-01, EVAL-01 and so on) refer to `.claude/reports/architecture-review-2026-12-01.md`, revision 4.
  Roles, severities and treatments in the register are proposals, not agreed ratings.
- When an item is open, say so. Do not improvise an answer to an open question.

## Architecture additions

1. **How are the query Lambda modules connected?**
   The handler calls the router. The router coordinates conversation, generation and answer policy.
   Interfaces define service dependencies; `src/compose.ts` wires AWS implementations and test fakes.
   Evidence: "Asking a question, end to end"; `src/compose.ts`; `src/modules/router/router.ts`.
2. **Does scheduled evaluation automatically score answers?**
   No. The optional scheduled Lambda calls the API and logs observations. Offline scoring is separate.
   The CI job `eval-gate` checks a fixture and can score supplied observations. A failing score can block review,
   contrary to D-213. The company pipeline has not run.
   Evidence: "Evaluation"; `infra/lambdas/eval-runner/index.ts`; `.gitlab-ci.yml`.
3. **Did Cursor use the MCP test gateway?**
   Cursor is the intended client and remains untested. One other client received a cited answer.
   Evidence: "What's next: MCP through AgentCore Gateway"; `docs/connect-ai-coding-tool.md`.

4. **How many conversation turns are kept, and why not more?**
   6 by default. It is the setting `conversationWindowTurns` (1 to 20), like `dailyCap`. Each extra turn adds its
   question and answer to 2 model calls, so the window keeps the cost per question bounded; the daily cap counts
   questions, not tokens. Evidence: `contracts/query-settings.ts`; D-273.

## Engineers new to RAG

1. **What is RAG, in one sentence?**
   The system first finds the passages in our documentation that match the question, then gives them to a
   model with an instruction to answer only from them and cite them.
   Evidence: "What exactly is retrieval-augmented generation?"; `SYSTEM_PROMPT` in `src/implementations/bedrock/converse-generation.ts`. Status: decided.

2. **Is the model trained on our documents?**
   No. The model is never retrained. Changed content reaches answers after the next successful sync and
   indexing job, through retrieval.
   Evidence: "What happens when you ask a question"; ADR-0017. Status: decided.

3. **What is an embedding, and why does "communications" find "comms"?**
   An embedding model turns a passage into 1,024 numbers; related meanings point in similar directions. Our
   recorded answer used hybrid search, meaning plus keywords, so the recording does not isolate the semantic half.
   Evidence: "An embedding model turns text into numbers"; "Backstage live demo"; trace 9ff10618. Status: measured on sample pages only.

4. **Why do I sometimes get "I couldn't find an answer to this in the docs"?**
   The generated answer cited no retrieved passage, cited a passage number that does not exist, failed the grounding
   score of 0.6, or the non-answer check said it does not answer. A refusal is a normal response, not an error.
   A non-answer shows the model's own reply, not the fixed sentence.
   Evidence: "When a question is refused"; `AnswerPolicy.finalise` in `src/modules/answering/answer-policy.ts`. Status: decided; the 0.6 threshold is uncalibrated.

5. **Can it answer from two documents at once?**
   Yes, when one retrieval pass returns passages from both. The recorded escalation answer cited 3 pages from
   both sources. It does not search a second time.
   Evidence: "Backstage live demo" (trace ee667d28); D-142. Status: shown on sample pages.

6. **Does a citation mean the answer is right?**
   No. A citation shows where the answer came from, so you can check it. A cited answer swapped 2 steps of the
   incident process and still came back as an answer.
   Evidence: "When a question is refused" (trace 79b28d9b). Status: open (EVAL-01).

7. **How current are the answers?**
   Two syncs a day are scheduled, at 03:00 and 12:00 UTC. A sync is current only when it completes; a held
   lock can skip runs. After 48 hours, answers carry a warning. If the status read fails, the answer still goes
   out, with the index age shown as unknown.
   Evidence: "How we import documents from Confluence and GitLab"; "Staleness and cost management"; ADR-0027; SYNC-01. Status: decided; freshness on real sources not measured.

8. **Why not use ChatGPT or Claude directly?**
   A model on its own has no access to our current internal documentation, so it cannot reliably answer
   from it and cannot cite our pages.
   Evidence: "How can I use AI to help with this problem?". Status: engineering judgement (no ADR).

9. **Why does the answer not appear word by word?**
   Answers do not stream. The grounding check compares the complete answer with the cited passages and the
   question, so HIBA returns the answer in 1 response after that check. A streamed answer would reach the reader
   before the check, and a failed check would then replace text the reader had already seen.
   Evidence: "Asking a question, end to end"; D-325. Status: decided.

## Principal engineers

1. **Why RAG rather than better search?**
   Search leaves the combining to the engineer, which is the opening problem. No ADR records the choice; it is
   engineering judgement. The register proposes revisiting it if company evaluation shows retrieval adds too
   little over search.
   Evidence: register section 3, "Knowledge access". Status: open to evidence.

2. **Why not fine-tune a model, or put all the documentation into every prompt?**
   Fine-tuning suits stable behaviour, not facts that change every week: a tuned model is out of date when a
   page changes, and on its own it has no page to cite. All pages in one prompt do not fit, and every question
   would pay for all of them. Retrieval can cite and can refuse. No ADR records this; it is engineering judgement.
   Evidence: "How can we make internal information available to an LLM?"; register section 3, "Knowledge access"; Lewis et al. (2020). Status: decided (judgement).

3. **Why S3 Vectors and not OpenSearch Serverless or Aurora pgvector?**
   Two decisions. Owning the vector store (ADR-0017: control, EU embeddings, our own conversation store) rules
   out a Managed KB, but not these two: both could live in our account. Between owned stores the records give
   running cost and operations: OpenSearch Serverless has a standing cost with or without questions; Aurora
   pgvector has a cost floor, a database to operate and, at the time, semantic-only search. S3 Vectors had the
   lowest running cost and plain CloudFormation. The stores were not benchmarked.
   Evidence: ADR-0017; D-148; D-01; `docs/system/alternatives-and-cost.md` options table (OpenSearch standing
   price not re-checked); archive ADR-0015 rethink (Aurora); "Vector store considerations". Status: decided (not measured).

4. **Why keep the Bedrock Knowledge Base at all, if queries bypass it?**
   It does the indexing work: parsing, chunking, embedding and writing vectors, as one native CloudFormation
   resource. Its query APIs offer no hybrid search on S3 Vectors, so the application owns the query path.
   Evidence: D-109, D-180, D-203; "Phase 2: indexing documents for search". Status: decided (constraint).

5. **Why a single retrieval pass and not an agent loop?**
   Bounded cost per question, one answer check, and no evidence yet that our questions need it. The managed
   agentic option needs a Managed KB (closed) and its guardrails cannot mask. Reopens if multi-hop questions
   fail, with a new ADR.
   Evidence: D-142, D-148; "Asking a question, end to end". Status: decided, with a reopen condition.

6. **How strong is the hybrid retrieval evidence?**
   Small. On 8 exact-identifier cases, hybrid ranked the expected page first for 5 against 4. The top-12 hit
   rate was 25 of 25 for both. 2 cases may have been reworded after the run.
   Evidence: `.claude/reports/retrieval-ab-2026-11-26.md`; D-180; EVAL-04. Status: measured (preliminary).

7. **Why semantic chunking at 512 tokens?**
   AWS guidance, with fixed 512 with 20 % overlap and hierarchical chunking as recorded alternatives. Not
   benchmarked on our documents. A change replaces the data source and re-indexes.
   Evidence: "Chunking"; ADR-0021; D-128; D-22. Status: decided (guidance, not measured).

8. **Why Titan Text Embeddings V2 at 1,024 dimensions?**
   The recorded default, available in eu-west-1, to be revisited if measurements show a failure. Not compared
   with other models.
   Evidence: archive ADR-0015:38; ADR-0017:35. Status: decided (default).

9. **What is the biggest design risk?**
   Unauthenticated access in the default mode, then indirect prompt injection through configured pages, then
   unmeasured answer quality on company data.
   Evidence: SEC-01, SEC-02, EVAL-01; the discussion points in the "Any questions?" notes. Status: open.

10. **How does this compare with our existing search, or an approved enterprise knowledge assistant?**
   Not measured against either. Search returns pages and leaves the combining to the reader, the opening
   problem. Of the managed assistants, Amazon Q Business was closed (no GitLab connector, no model choice,
   about 400 USD a month fixed at 100 users) and Amazon Kendra is closed to new customers. No company-approved
   assistant was assessed. The register's revisit condition: if company evaluation shows retrieval adds too
   little over simpler access.
   Evidence: D-149; `docs/system/alternatives-and-cost.md`; register section 3. Status: open to evidence.

## Platform engineers

1. **What happens if a sync fails half-way?**
   A document that cannot be read makes that source's import incomplete:
   the index request is still sent, so the changes are indexed, but the last complete sync does not move. If every
   project cannot list, no request is sent and the lock is released. An unsafe write fails the import: the workflow
   waits for running importer calls, releases the lock and emails. The other source is unaffected, because it runs in
   its own execution. An unreadable project or space is different: if the other projects or spaces and the cleanup complete, the last
   complete sync advances with `partial` set (D-74).
   Evidence: "When an import fails"; "Each source syncs independently"; `infra/constructs/import-source-construct.ts`; D-257, D-265. Status: decided; tested in the simulator, not on real sources.

2. **What does the index serve after a failed Bedrock ingestion job?**
   Unknown. The design assumes the previous vectors keep serving; no test has shown it.
   Evidence: SYNC-04. Status: open; closes with a forced-failure test in development.

3. **Do deleted pages leave the index?**
   They leave S3 (tested). Their vectors are designed to leave at the next completed job; not demonstrated.
   Evidence: DATA-02; RUNBOOK.md:264-266. Status: open; closes with a controlled withdrawal test.

4. **Can an import and an indexing run overlap on one source?**
   No. The import takes the per-source lock and keeps it when it sends the index request; the IndexSource
   run takes the lock over and releases it with the commit. Nothing renews it. The source is never
   unlocked in between. A request that arrives after its lock was released is refused (`LockLost`).
   Evidence: ADR-0022 (Locking decision); D-265. Status: decided; deployed to dev with a mock source, not on real sources.

5. **Who records that indexing completed?**
   IndexSource. After a complete job following a complete import, its finalise Lambda writes the marker
   (with the partial status) and releases the lock in one DynamoDB transaction, then publishes a metric.
   Evidence: `infra/constructs/index-source-construct.ts`; `finalise` in `ingestion/handlers/finalise-index.ts`. Status: decided (verified in code).

6. **What happens under Bedrock throttling?**
   502, no retry. Whether the throttle alarm counts Converse throttles in our account is unverified.
   Evidence: OPS-03; `src/implementations/aws-client-config.ts:7-10`. Status: open; closes with a development load test.

7. **How is production deployed?**
   Only from CI, after a reviewed diff, with a settings file validated before deploy. Production has never been
   deployed, the pipeline has never run, and the settings file holds placeholders.
   Evidence: OPS-02. Status: open; company deployment untested.

8. **Who gets the alarms?**
   Nobody yet: the alert address is a placeholder. The production configuration check refuses to deploy with it.
   Evidence: OPS-01; `infra/deployment-config.ts:260-261`. Status: open; set at deploy and test delivery.

9. **Who operates it?**
   Nobody is named yet. The runbook covers each alarm and its first action, but there is no operational owner,
   no feedback reviewer and no on-call arrangement. A named operational owner is needed for company use.
   Evidence: `docs/RUNBOOK.md`; OPS-01. Status: open.

## Security reviewers

1. **Who can call the API?**
   In the default mode `none`, anyone with the URL. In `secret-header`, holders of one shared secret, with
   follow-up sessions bound to the user header. `secret-header` is implemented, not validated deployed. My
   recorded decision (ADR-0019) is not an organisational security approval.
   Evidence: SEC-01; ADR-0019, ADR-0020. Status: decided (owner-accepted risk); a company security review is open.

2. **Can company content be exposed during deployment?**
   The recommendation puts the access boundary in place before any company page is indexed.
   Evidence: SEC-01. Status: proposed, not agreed.

3. **What stops a sensitive page being indexed?**
   The deployment configuration names the projects and spaces to import, and the importer reads only that list.
   There is no separate approval step and no control per page: everyone with access to Backstage can read what
   is indexed. Each configured project or space must be one that every employee can already read.
   Evidence: "Configuring the spaces and projects to import"; SEC-04; ADR-0010; D-269. Status: decided; the check
   of open-to-all pages in each configured project or space before the first company sync is open (SEC-04).

4. **What about prompt injection in a page?**
   Retrieved passages are not screened, and grounding passes an answer that the poisoned passage supports.
   No safeguard is evaluated; 20 adversarial cases are planned, none written.
   Evidence: SEC-02; failure-modes.md S4; "The guardrails we enabled". Status: open.

5. **Are all model calls guarded?**
   No. The follow-up rewrite and the non-answer check call the model without a guardrail, with the same EU
   profile and client.
   Evidence: SEC-03; `converse-generation.ts` (the rewrite call); `bedrock-non-answer-check.ts`. Status: open.

6. **Is personal data masked?**
   Six types are configured for masking in the answer: addresses, passwords, AWS access and secret keys, card
   numbers, UK National Insurance numbers. Names, emails and phone numbers are deliberately not masked. Masking
   in a live answer is not yet shown: the live test was refused by grounding (0.47).
   Evidence: `OUTPUT_PII_ENTITIES` in `infra/constructs/query-guardrails.ts`; "The guardrails we enabled". Status: configured; not validated live.

7. **What is logged, and for how long?**
   Question text, source IP, outcome, retrieved and cited pages, trace id and latency, for 1 month. No answer
   text. The data-flow inventory is a draft.
   Evidence: DATA-01, DATA-03; "Where to look when an answer goes wrong". Status: open (retention review; investigation requirement to agree).

8. **Has a threat model or penetration test been done?**
   No. The closest are the failure-mode table and a lightweight STRIDE pass. cdk-nag and IAM Access Analyzer
   are not in use.
   Evidence: SEC-05, SEC-06. Status: open; a proportionate security review before company users read answers.

9. **What happens when a page's permissions change, or a sensitive page must be withdrawn?**
   There is no per-page permission sync. A page the service account can no longer read drops out of the
   listing and is removed from S3 at the next sync; its vectors are designed to go at the next complete
   ingestion job, which is not yet demonstrated. A whole project or space that becomes unreadable is kept,
   with an alarm, and answers look normal. For an urgent withdrawal the runbook deletes the page's S3 objects and
   metadata files, starts a sync by hand, confirms that the ingestion job ended `COMPLETE`, and asks about the
   withdrawn text in a new conversation. If every answer must stop meanwhile, the Spend stop does that. Marking a
   page deprecated removes it from retrieval after the next sync.
   Evidence: `docs/RUNBOOK.md`, "Withdrawn content"; D-313; DATA-02; SEC-04. Status: open (a live withdrawal drill
   for each source).

## AI engineers

1. **How is grounding checked?**
   A second Bedrock guardrail, contextual grounding, scores the answer against the cited passages and the
   question; below 0.6 the user gets a refusal. If the service is unavailable, the request fails closed with 502.
   Evidence: ADR-0008; `guardrails-grounding.ts`. Status: decided; threshold uncalibrated.

2. **What happens with a mix of valid and invalid citation numbers?**
   The whole answer is refused. Any marker that names no passage in the prompt makes the answer empty, even
   when other markers are valid. An out-of-range number glued to a word, such as `rows[0]`, is treated as text; an in-range glued number still counts as a citation.
   Evidence: `parseCitationMarkers` in `converse-generation.ts`; D-209. Status: decided (verified in code).

3. **What does a passing evaluation case prove?**
   That the expected page was cited, or the system refused when it should, and with judges on, faithfulness
   above 0.75. Correctness and relevance scores are reported, not enforced.
   Evidence: EVAL-01; `FAITHFULNESS_FAILS_AT` and `scoreCase` in `eval/scoring.ts`. Status: open.

4. **Why was hybrid kept when faithfulness fell to 0.983?**
   The drop is one case. Semantic-only refused it on both runs; hybrid answered it correctly with a small
   inference (judge 0.75). I judged a correct answer better than a refusal; no tolerance was set in advance.
   0.983 is the factual-category mean over answered cases: (14 x 1.0 + 0.75) / 15. A refusal has no judge
   score, so semantic-only's 1.000 covers the 14 it answered. How the 2 runs were combined is not recorded.
   Two cases (ce1, ce4) may have been reworded after the comparison (EVAL-04).
   Evidence: D-180; AI-01; `aggregate` in `eval/scoring.ts`. Status: decided; revisit on the company set.

5. **Why Claude Haiku 4.5?**
   It is cheaper per question, and it is available through an EU inference profile (Sonnet 4.5 is marked Legacy
   in the dev account). It also runs the non-answer check. No run compares other models; the owner keeps Haiku 4.5
   for now.
   Evidence: "Choosing the model"; D-45 and its amendment; D-288. Status: decided.

6. **How many model operations does one question make?**
   A first answered question: 1 embedding, 2 Converse calls (answer and non-answer check), 1 grounding
   evaluation. A follow-up adds a rewrite call. Plus 1 S3 Vectors query.
   Evidence: "When a question is refused" (notes). Status: decided (verified in code).

7. **Why were denied topics removed?**
   After tuning they still blocked 4 of 18 legitimate questions and 1 of 4 held-out ones. The trial measured
   false blocks, not what the policy would have prevented.
   Evidence: D-155; `docs/decision-log.md`. Status: measured (small trial).

8. **How stable are the answers between runs?**
   Not measured. The runner has no repeat option; results so far come from one or two runs.
   Evidence: `eval/live-runner.mjs`; D-180 (2 runs each). Status: open; repeated runs in operation.

9. **Why 12 passages?**
   It is a configured depth, not a tuned one. No sensitivity test is recorded. A larger depth gives the model
   more evidence and costs more input tokens per question; a smaller one risks missing a page. The reranker is
   supported and off.
   Evidence: `numberOfResults` in `deployment/production.json`; register section 3 (retrieval depth, reranking).
   Status: open; a sweep on the company set.

10. **How reliable are the automated judges?**
   They are another model's opinion, not human-approved answers. In the fault test the scorer's threshold was
   set from, every wrong answer scored 0.75 or lower and every correct answer 1.0. An earlier custom judge was
   dropped because it caught no fault the AWS judges missed. The judges have not been checked against
   content-owner reference answers on company data.
   Evidence: `FAITHFULNESS_FAILS_AT` in `eval/scoring.ts`; D-155; EVAL-01. Status: open; compare with approved company answers.

11. **If hybrid was adopted with a 0.75 answer, does a 0.75 answer pass an evaluation case?**
   No. With the judges on, a faithfulness score of 0.75 or below fails the case, and refusing an answerable
   case fails it too, so case c4 fails under either retriever. Adopting hybrid chose between two retrievers;
   it did not accept that answer as passing.
   Evidence: `FAITHFULNESS_FAILS_AT` and `scoreCase` in `eval/scoring.ts`; D-180. Status: decided (verified in code).
