# GitLab CI pipeline

In order to check every change before it reaches production, we run a GitLab CI pipeline defined in `.gitlab-ci.yml`. The pipeline runs 6 validation jobs on every push to a branch, and it has 2 manual jobs that review and deploy to production.

The repository remote is GitHub, and the Owner sets up the company GitLab project that runs the pipeline, its runner and its CI/CD variables, as [Set up the GitLab project](deploy/deploy.md#set-up-the-gitlab-project) describes.

## Jobs and stages

The pipeline runs 3 stages in order: `validate` (checks code with no AWS credentials), `review` (manual production diff) and `deploy` (manual production deploy after review).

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

The `eval-gate` job runs `pnpm run eval:score` against `eval/fixtures/evaluation_set.json`, `eval/fixtures/pass_marks.json` and `eval/fixtures/observations-below-pass-mark.json` and expects exit code 1. When `EVAL_OBSERVATIONS` holds a path from the repository root, the job also scores that file without blocking.

??? note "Reusable setup blocks and version pins"

    Two `!reference` blocks install tools safely:

    - `.pnpm-setup` activates the pinned pnpm version via Corepack using the exact version and sha512 hash in `package.json` (`packageManager`), with no shell-piped installer.
    - `.awscli-v2-setup` downloads the official AWS CLI v2 zip of the version `AWSCLI_VERSION` (a versioned URL), refuses it unless its SHA-256 equals the pinned value for the runner architecture (`AWSCLI_SHA256_X86_64` or `AWSCLI_SHA256_AARCH64`), and only then unzips and installs it. It then checks offline that `bedrock` and `s3vectors` exist. To change the version, download both zips, hash them with `shasum -a 256`, and edit the 3 variables together. The hashes come from a download of the official URL, not from a published checksum: AWS publishes a PGP signature for each zip, and the repository does not check it.

    Image tags follow `.nvmrc` (Node) and `.python-version` (Python; the docs builder accepts Python 3.11+). Every Node job uses the same image, `node:24-bookworm`, so the Debian release does not change between jobs. Three tests keep the pins and this page in sync with `.gitlab-ci.yml`:

    | Test | What it pins |
    |---|---|
    | `tests/toolchain-pnpm.test.ts`, `tests/toolchain-version.test.ts` | The version pins |
    | `tests/doc-drift.test.ts` | That this page names every `validate` job |
    | `tests/ci-dependency-audit.test.ts` | The `dependency-audit` job, the production job rules, one image tag for the Node jobs, and the pinned and verified AWS CLI |

## Rules for the production jobs

Before a production job can run, each of these rules must pass.

1. Both jobs exist only when the CI/CD variable `DEPLOYMENT_ENABLED` is "true" (`$DEPLOYMENT_ENABLED == "true"`); otherwise GitLab sets `when: never`.
2. Both jobs run only on the default branch, because the rules of both jobs require `$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH`. A merge request pipeline (a merge request is a proposed change that waits for review) sets no `CI_COMMIT_BRANCH`, so neither job runs there. Both jobs also have `resource_group: production`, so GitLab runs 1 of them at a time.
3. Each job is `when: manual` with `allow_failure: false`, so GitLab waits until a person starts the job by hand, and the pipeline stays blocked until then.
4. `DEPLOYMENT_ENABLED` must be a protected CI/CD variable, which the Owner sets in the company GitLab project, so only protected branches see it. The YAML cannot enforce this GitLab setting. `deploy-production.ts`, the script that `pnpm run deploy:production` runs, does not read `CI_COMMIT_REF_PROTECTED`, so this variable setting is what keeps the deploy jobs off unprotected branches.
5. `deployment:production` uses `environment: production`, and the Owner protects that environment in the company GitLab project.
6. The review job records the revision, the configuration hash, the account, the stacks and the SHA-256 hash of the synthesised CloudFormation templates (the `*.template.json` files that `cdk synth` writes) in the review artifact. Each job synthesises once, and the CDK commands read that folder through `--app cdk.out`: the review job runs `cdk diff` on the folder it hashed, and the deploy job runs `cdk deploy` on the folder it hashed. When the deploy job runs, it compares the hash of its own synthesis with the recorded hash. If the hash differs, the job stops with "the synthesized templates differ from the reviewed templates". Then run the review job again. `deploy-production.ts` accepts only the revision, configuration hash, account and stacks that `deployment:review` recorded. It also refuses to run outside GitLab CI.

## The project and its variables

The pipeline file cannot set the runner, the protected branch, the protected environment or the CI/CD variables, so the Owner sets them in the company GitLab project. The list, with the runner's network hosts and the rights of the AWS identity, is in [2. Deploy](deploy/deploy.md#set-up-the-gitlab-project). The header comment of `.gitlab-ci.yml` names a destination project that is still a placeholder. GitLab ignores the comment, and you do not edit it.

## Run the same checks locally

The `frontend` and `dependency-audit` jobs run the commands in the job table above in the same way on a laptop, in `frontend/` and in the repository root. The `backend` job runs `pnpm run check`, which also runs the ingestion tests, `cfn-lint` runs locally via `pnpm run lint:cfn`, and the `documentation` job runs `zensical build --strict` after `python -m pip install --disable-pip-version-check -r requirements.txt`. To run the toolchain check and these commands on a laptop in the order we run them, see the Commands section of the [rules for developers and agents](agent-rules.md#commands).

`deploy:validate` checks `deployment/production.json` and makes no AWS call. No CI job runs it, so run it on your machine before you push. `deploy:review` produces the review artifact, and the job `deployment:review` runs it:

```bash
pnpm run deploy:validate --config deployment/production.json
pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json
```

In the review job, `deploy:review` works in this order:

1. It refuses the placeholders that the review does not accept, which are the destination account and a half-configured source.
2. It asks AWS STS, which is the AWS service that tells which account the credentials belong to, which account it is using, and refuses when it is not `expectedAccountId`.
3. It checks the `project` cost-allocation tag. Before the first deploy an inactive tag only warns. Once the stacks exist, an inactive tag fails the job. When the job cannot read the tag status from Billing, or cannot tell whether the stacks exist, it only warns.
4. It reads the vector index mode, which must be `ENHANCED` once the index exists.
5. It reads the grounding guardrail of the live stack and reports it, and only warns when it is wrong.
6. It runs the model Region check, which refuses any model that routes outside the EU.
7. It synthesises the stacks into `cdk.out` and hashes the templates.
8. It runs `cdk diff`, which compares those templates with the deployed stacks.
9. It writes the review artifact with the revision, the configuration hash, the account, the stacks and the template hash.

The deploy command accepts only that same revision, hash, account and the same 2 stacks.

The production command, `pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json`, runs only inside the protected manual GitLab job.

Do not run the production command locally, and do not set `GITLAB_CI` yourself. Setting it makes the command run `cdk deploy` with approval prompts turned off, so nothing would ask a person to approve the deploy.

## What needs a real pipeline run

In order to confirm the production path, which no laptop can run, we make these checks in a real pipeline run in the company project. No local check covers these points. A real run must show that:

- `corepack enable` works on `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check`, `cdk synth` and `cfn-lint` pass on a clean runner, and the `frontend` job passes its install, `format:check`, `lint`, `typecheck`, `test` and `pack:check` steps in that order.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.

The deploy jobs run only in GitLab CI, so nothing detects a fault in the production path before its first run. We track this as a high-severity design gap that the first run must close before go-live, and [Status and risks](system/status-and-risks.md) lists what is outstanding.

To confirm the first real run, we make the 2 checks below in the log and the artifacts of the pipeline run in the company project.

### How to check that the pipeline installs pnpm through Corepack

Corepack checks the sha512 hash of the `packageManager` pin, so no downloaded script runs in a shell. `tests/toolchain-pnpm.test.ts` requires the hash and forbids piping a downloaded installer to a shell in CI.

1. Read the install step in the log of the pipeline run.
2. Check that the pnpm version from Corepack is the version that the `packageManager` field in `package.json` names, and that there is no `get.pnpm.io` download.

If a Corepack hash error appears, the pinned hash does not match, so stop and report, because `package.json` would need a change.

### How to check the template hash

1. Open the review job artifact `deployment-review.json` and check that it has the key `templatesSha256` with 64 hex characters. If the key is missing, the job ran an old revision, so run `deployment:review` again.
2. Run the deploy job after the review job, on the same revision, and check that the job does not print "the synthesized templates differ from the reviewed templates".

The hash in CI must match the hash computed locally, and we have not yet compared the 2 in a CI run.

If the job refuses, the templates changed, so run the review job again and approve the new diff. If the revision did not change, the CI output is not repeatable, so stop and report both hashes.

To check that the deployed system answers after a production run, follow the [release checks](release-checks.md), which call the API.
