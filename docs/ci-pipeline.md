# GitLab CI pipeline

We check every change before it reaches production with a GitLab CI pipeline defined in `.gitlab-ci.yml`.

## Jobs and stages

The pipeline runs 3 stages in order: `validate` (checks code with no AWS credentials), `review` (manual production diff) and `deploy` (manual production deploy after review).

Each row in this table is 1 job.

| Job | Stage | Image | Runs | When |
|-----|-------|-------|------|------|
| `backend` | validate | `node:24-bookworm` | `pnpm install --frozen-lockfile`, `pnpm run check` (format check, typecheck, Biome lint, mermaid lint, vitest, `cdk synth`), and `pnpm run synth:cfn` (synthesizes the 3 CloudFormation lint contexts as artifacts) | every push to a branch |
| `cfn-lint` | validate | `python:3.14` | `python -m pip install -r requirements.txt`, then `cfn-lint cdk.out-cfn/*/*.template.json` against `eu-west-1` (`.cfnlintrc.yaml`) | every push to a branch, needs `backend` artifacts |
| `eval-gate` | validate | `node:24-bookworm` | `pnpm run eval:score` must exit 1 on the below-pass-mark fixture (a stored test input); if `EVAL_OBSERVATIONS` is set, it scores that file and reports the result; the score blocks nothing | every push to a branch |
| `documentation` | validate | `python:3.14` | `python -m pip install -r requirements.txt`, then `zensical build --clean --strict` | every push to a branch |
| `frontend` | validate | `node:24-bookworm` | in `frontend/`: install, `format:check`, `lint`, `typecheck`, `test`, `pack:check` (packs both Backstage plugin tarballs and fails if one imports something it does not declare or ship) | every push to a branch |
| `dependency-audit` | validate | `node:24-bookworm` | `pnpm audit --prod --audit-level=high` in the repository root, then the same in `frontend/`; fails on any high or critical advisory in production dependencies | every push to a branch |
| `deployment:review` | review | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:review`; writes `deployment-review.json`, the review artifact, a file that the deploy job reads | manual, with the production rules (below) |
| `deployment:production` | deploy | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:production` with the review artifact | manual, with the production rules (below), needs `deployment:review` |

??? note "Reusable setup blocks and version pins"

    `.pnpm-setup` activates the pnpm version pinned in `package.json` (`packageManager`, with its sha512 hash) through Corepack.

    `.awscli-v2-setup` installs AWS CLI v2 version `AWSCLI_VERSION` only if the zip matches the SHA-256 for the runner architecture, then checks offline that `bedrock` and `s3vectors` exist.

    To change the version, download both zips, hash them with `shasum -a 256` and edit `AWSCLI_VERSION`, `AWSCLI_SHA256_X86_64` and `AWSCLI_SHA256_AARCH64` together. Image tags follow `.nvmrc` and `.python-version`.

## Rules for the production jobs

1. Both jobs exist only when the CI/CD variable `DEPLOYMENT_ENABLED` is "true" (`$DEPLOYMENT_ENABLED == "true"`); otherwise GitLab sets `when: never`.
2. Both jobs run only on the default branch, because the rules of both jobs require `$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`. A merge request pipeline sets no `CI_COMMIT_BRANCH`, so neither job runs there. Both jobs also have `resource_group: production`, so GitLab runs 1 of them at a time.
3. Each job is `when: manual` with `allow_failure: false`, so GitLab waits until a person starts the job by hand, and the pipeline stays blocked until then.
4. `DEPLOYMENT_ENABLED` must be a protected CI/CD variable, which the Owner sets in the company GitLab project, so only protected branches and tags receive it. The YAML cannot enforce this GitLab setting, and `deploy-production.ts` does not read `CI_COMMIT_REF_PROTECTED`. Other protected branches still receive the variable; the default-branch rule in item 2 is what keeps the deploy jobs off them.
5. `deployment:production` uses `environment: production`, and the Owner protects that environment in the company GitLab project.
6. The documentation job publishes `site/`. The review job consumes and republishes that artifact, and the deploy job consumes the review job's copy. Both syntheses use the same built files.
7. The review artifact records the revision, the configuration hash, the account, the stacks and the SHA-256 hash of the synthesised templates. Each job synthesises once and its CDK commands read that folder through `--app cdk.out`. The deploy job stops with "the synthesized templates differ from the reviewed templates" when its own hash differs from the recorded one. Then run the review job again. `deploy-production.ts` accepts only what `deployment:review` recorded, and its `deploy` command refuses to run outside GitLab CI, while `validate` and `review` run locally.

## The project and its variables

The Owner sets the runner, the protected branch, the protected environment and the CI/CD variables in the company GitLab project, as [Deploy through GitLab CI](deploy/deploy.md#set-up-the-gitlab-project) lists.

## Run the same checks locally

[Run the green checkpoint](developer-getting-started.md#run-the-green-checkpoint) lists the validation commands for a laptop.

`deploy:validate` checks `deployment/production.json` and makes no AWS call. No CI job runs it, so run it on your machine before you push. `deploy:review` produces the review artifact, and the job `deployment:review` runs it:

```bash
pnpm run deploy:validate --config deployment/production.json
pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json
```

In the review job, `deploy:review` works in this order:

1. It refuses the placeholders that the review does not accept, which are the destination account and a half-configured source.
2. It asks AWS STS which account the job is using, and refuses when that account is not `expectedAccountId`.
3. It checks the `project` cost-allocation tag. Before the first deploy an inactive tag only warns. Once the stacks exist, an inactive tag fails the job. When the job cannot read the tag status from Billing, or cannot tell whether the stacks exist, it only warns.
4. It reads the vector index mode, which must be `ENHANCED` once the index exists.
5. It reads the grounding Guardrail of the live stack and reports it, and only warns when it is wrong.
6. It runs the model Region check, which refuses any model that routes outside the EU.
7. It synthesises the stacks into `cdk.out` and hashes the templates.
8. It runs `cdk diff`, which compares those templates with the deployed stacks.
9. It writes the review artifact with the revision, the configuration hash, the account, the stacks and the template hash.

Before deployment, `cdk synth` checks the query settings and the `eu.` prefix on system model profiles. A test in `pnpm run check` checks that every query Lambda variable is in the contract. The deploy tools verify EU routing and the vector index mode at review.

??? example "The checks before a deploy"

    ```mermaid
    %%{init: {"flowchart": {"wrappingWidth": 160, "nodeSpacing": 25, "rankSpacing": 35, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
    flowchart TD
        CTX[CDK context: modelArn, nonAnswerCheckModelArn,<br/>indexWarnAfterHours,<br/>rerankerModelArn,<br/>guardrailTier, embeddingModelArn] --> SYN{cdk synth}
        ENVC[contracts/query-settings.ts<br/>every QueryFn setting] --> TEST[env-contract test<br/>pnpm run check]
        SYN -->|assertEuModelArn - rejects a system<br/>inference profile whose prefix is not eu.| STACKS[2 stacks: AskHibaIngestionStack,<br/>AskHibaRetrievalStack<br/>docsSite=true adds docs routes]
        TEST -->|variable not in the contract| TFAIL[test fails]
        SYN -->|unknown guardrailTier,<br/>sourceImport concurrency over 40,<br/>syncSchedulesEnabled with sourceMock| STOP[synth fails]
        STACKS --> NATIVE[S3 Vectors Knowledge Base, Lambda, API GW, DynamoDB,<br/>Step Functions, InputOutputGuardrail - native CDK]
        PRE[Live checks at review:<br/>deploy-dev.sh --checks /<br/>pnpm run deploy:review] --> RES{checkModelRegion<br/>GetInferenceProfile destinations}
        RES -->|all in<br/>EU_INFERENCE_REGIONS| DEP[deploy]
        RES -->|any other Region| REF[refuse]
        REV[pnpm run deploy:review -<br/>production] --> IDXM{indexModeVerdict<br/>vector index mode}
        IDXM -->|ENHANCED, or no<br/>index yet - warn| DEP
        IDXM -->|any other mode| REF
    ```

The production command, `pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json`, runs only inside the protected manual GitLab job.

Do not run the production command locally, and do not set `GITLAB_CI` yourself. Setting it makes the command run `cdk deploy` with approval prompts turned off, so nothing would ask a person to approve the deploy.

## What needs a real pipeline run

We confirm the production path, which no laptop can run, by checking these points in a real pipeline run in the company project. A real run must show that:

- `corepack enable` works on `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check`, `cdk synth` and `cfn-lint` pass on a clean runner, and the `frontend` job passes its install, `format:check`, `lint`, `typecheck`, `test` and `pack:check` steps in that order.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.

[Status and risks](system/status-and-risks.md) lists what is outstanding. The 2 checks below use the log and artifacts of the pipeline run.

### How to check that the pipeline installs pnpm through Corepack

1. Read the install step in the log of the pipeline run.
2. Check that the pnpm version from Corepack is the version that the `packageManager` field in `package.json` names, and that there is no `get.pnpm.io` download.

If a Corepack hash error appears, the pinned hash does not match, so stop and report, because `package.json` would need a change.

The hash in CI must match the hash computed locally. We have not yet compared the 2 in a CI run.

### How to check the template hash

1. Open the review job artifact `deployment-review.json` and check that it has the key `templatesSha256` with 64 hex characters. If the key is missing, the job ran an old revision, so run `deployment:review` again.
2. Run the deploy job after the review job, on the same revision, and check that the job does not print "the synthesized templates differ from the reviewed templates".

If the job refuses, the templates changed, so run the review job again and approve the new diff.

If the revision did not change, the CI output is not repeatable, so stop and report both hashes.

To check that the deployed system answers after a production run, follow the [release checks](release-checks.md), which call the API.
