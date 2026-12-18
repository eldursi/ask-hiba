# GitLab CI pipeline

In order to check every change before it reaches production, we run a GitLab CI pipeline, defined in `.gitlab-ci.yml` at the repository root. CI (continuous integration) is a set of automatic checks that run on every change.

5 validation jobs run on every push to a branch, and 2 manual jobs review and deploy to production.

The repository remote is GitHub, and the Owner (the person who makes the decisions for this project) names the company GitLab project that runs the pipeline. The Deployer (the role that configures and deploys) sets up that project, its runner (the machine that executes the jobs) and its CI/CD variables (the settings that the jobs read) as [2. Deploy](deploy/deploy.md#set-up-the-gitlab-project) describes.

## Jobs and stages

The pipeline runs 3 stages in order. The `validate` stage checks the code: its jobs run at the same time and need no AWS credentials. The `review` stage shows the production diff, and a person starts its job by hand. The `deploy` stage deploys to production, and its job runs only after the review job.

The file keeps 2 reusable blocks of setup steps, which jobs include with GitLab's `!reference` keyword:

- `.pnpm-setup` activates pnpm, the package manager that installs the project's dependencies, with Corepack
  (the tool included with Node 24 that downloads the pinned package manager). `packageManager` in
  `package.json` names the exact version and its sha512 hash. Corepack refuses a download that does not match
  the hash, and no downloaded script runs in a shell.
- `.awscli-v2-setup` installs AWS CLI v2 (the AWS command-line tool) from the official zip. It then
  checks, without network access, that the `bedrock` and `s3vectors` commands exist.

| Job | Stage | Image | Runs | When |
|-----|-------|-------|------|------|
| `backend` | validate | `node:24` | `pnpm install --frozen-lockfile`, then `pnpm run check` (typecheck, lint, mermaid lint, vitest, `cdk synth`) | every push to a branch |
| `eval-gate` | validate | `node:24` | `pnpm run eval:score` must exit 1 on the below-pass-mark fixture (a stored test input); if `EVAL_OBSERVATIONS` is set, it scores that file and reports the result; the score blocks nothing | every push to a branch |
| `documentation` | validate | `python:3.14` | `python -m pip install -r requirements-docs.txt`, then `zensical build --clean --strict` | every push to a branch |
| `frontend` | validate | `node:24` | in `frontend/`: install, `lint`, `typecheck`, `test`, `pack:check` (packs both Backstage plugin tarballs and fails if one imports something it does not declare or ship) | every push to a branch |
| `dependency-audit` | validate | `node:24` | `pnpm audit --prod --audit-level=high` in the repository root, then the same in `frontend/`; fails on any high or critical advisory in production dependencies | every push to a branch |
| `deployment:review` | review | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:review`; writes `deployment-review.json`, the review artifact, a file that the deploy job reads | manual, with the production rules (below) |
| `deployment:production` | deploy | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:production` with the review artifact | manual, with the production rules (below), needs `deployment:review` |

The `eval-gate` job runs `pnpm run eval:score` from the repository root against `eval/fixtures/evaluation_set.json`, `eval/fixtures/pass_marks.json` (the score a run must reach) and `eval/fixtures/observations-below-pass-mark.json` (a file of recorded answers to the evaluation questions), and it expects exit code 1.

When `EVAL_OBSERVATIONS` is set, the job also scores that file of observations (the variable holds a path from the repository root). The job prints that the run scored below its pass marks or was inconclusive, and it blocks nothing. When `EVAL_OBSERVATIONS` is not set, the job only runs the fixture check and scores no run of the system.

## Version pins and the tests that guard them

The image tags follow the version files: `.nvmrc` for Node and `.python-version` for Python. The docs builder itself needs Python 3.11 or newer, and the toolchain check (the script that checks the installed tool versions) accepts any version in that range. 3 tests keep these pins and this page in line with the pipeline file:

| Test | What it pins |
|---|---|
| `tests/toolchain-pnpm.test.ts`, `tests/toolchain-version.test.ts` | The version pins |
| `tests/doc-drift.test.ts` | That this page names every `validate` job |
| `tests/ci-dependency-audit.test.ts` | The `dependency-audit` job |

## Rules for the production jobs

Before a production job can run, each of these rules must pass.

1. Both jobs exist only when the CI/CD variable `DEPLOYMENT_ENABLED` is "true" (`$DEPLOYMENT_ENABLED == "true"`); otherwise GitLab sets `when: never`.
2. Neither job runs in a merge request pipeline (a merge request is a proposed change that waits for review), because the rules of both jobs require `$CI_PIPELINE_SOURCE != "merge_request_event"`.
3. Each job is `when: manual` with `allow_failure: false`, so GitLab waits until a person starts the job by hand, and the pipeline stays blocked until then.
4. `DEPLOYMENT_ENABLED` must be a protected CI/CD variable, which the Deployer sets in the company GitLab project, so only protected branches see it. The YAML cannot enforce this GitLab setting. `deploy-production.ts`, the script that `pnpm run deploy:production` runs, does not read `CI_COMMIT_REF_PROTECTED`, so this variable setting is what keeps the deploy jobs off unprotected branches.
5. `deployment:production` uses `environment: production`, and the Deployer protects that environment in the company GitLab project.
6. The review job records the revision, the configuration hash, the account, the stacks and the SHA-256 hash of the synthesised CloudFormation templates (the `*.template.json` files that `cdk synth` writes) in the review artifact. When the deploy job runs, it synthesises the templates again and compares the hash. If the hash differs, the job stops with "the synthesized templates differ from the reviewed templates". Then run the review job again. `deploy-production.ts` accepts only the revision, configuration hash, account and stacks that `deployment:review` recorded. It also refuses to run outside GitLab CI.

## The project and its variables

The pipeline file cannot set the runner, the protected branch, the protected environment or the CI/CD variables, so the Deployer sets them in the company GitLab project. The list, with the runner's network hosts and the rights of the AWS identity, is in [2. Deploy](deploy/deploy.md#set-up-the-gitlab-project). The header comment of `.gitlab-ci.yml` names a destination project that is still a placeholder. GitLab ignores the comment, and the Deployer does not edit it.

## Run the same checks locally

The `frontend` and `dependency-audit` jobs run the commands in the job table above in the same way on a laptop, in `frontend/` and in the repository root. The `backend` job runs `pnpm run check`, which also runs the ingestion tests, and the `documentation` job runs `zensical build --strict` after `python -m pip install --disable-pip-version-check -r requirements-docs.txt`. To run the toolchain check and these commands on a laptop in the order we run them, see the Commands section of the [rules for developers and agents](agent-rules.md#commands).

`deploy:validate` checks `deployment/production.json` and makes no AWS call. No CI job runs it, so run it on your machine before you push. `deploy:review` produces the review artifact, and the job `deployment:review` runs it:

```bash
pnpm run deploy:validate --config deployment/production.json
pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json
```

In the review job, `deploy:review` works in this order:

1. It asks AWS STS (the AWS service that tells which account the credentials belong to) which account it is using.
2. It runs `cdk diff`, which compares the templates with the deployed stacks.
3. It records the revision, the configuration hash and a hash of the synthesised templates.

The deploy command accepts only that same revision, hash, account and the same 2 stacks.

The production command, `pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json`, runs only inside the protected manual GitLab job.

Do not run the production command locally, and do not set `GITLAB_CI` yourself. Setting it makes the command run `cdk deploy` with approval prompts turned off, so nothing would ask a person to approve the deploy.

## What needs a real pipeline run

In order to confirm the production path, which no laptop can run, we make these checks in a real pipeline run in the company project. No local check covers these points. A real run must show that:

- `corepack enable` works on `node:24` and `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check` and `cdk synth` pass on a clean runner, and the `frontend` job passes its install, lint, typecheck, test and `pack:check` steps in that order.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.

The deploy jobs run only in GitLab CI, so nothing detects a fault in the production path before its first run. We track this as a high-severity design gap that the first run must close before go-live, and [Status and risks](system/status-and-risks.md) lists what is outstanding.

To confirm the first real run, we make the 3 checks below in the log and the artifacts of the pipeline run in the company project.

### How to check that the pipeline installs pnpm through Corepack

Corepack checks the sha512 hash of the `packageManager` pin, so no downloaded script runs in a shell. `tests/toolchain-pnpm.test.ts` requires the hash and forbids piping a downloaded installer to a shell in CI.

1. Read the install step in the log of the pipeline run.
2. Check that the pnpm version from Corepack is the version that the `packageManager` field in `package.json` names, and that there is no `get.pnpm.io` download.

If a Corepack hash error appears, the pinned hash does not match, so stop and report, because `package.json` would need a change.

### How to check that the review job writes the template hash

1. Open the review job artifact `deployment-review.json`.
2. Check that it has the key `templatesSha256` with 64 hex characters.

If the key is missing, the job ran an old revision, so run `deployment:review` again.

### How to check that the deploy job passes the hash check

1. Run the deploy job after the review job, on the same revision.
2. Check that the job does not print "the synthesized templates differ from the reviewed templates".

The hash in CI must match the hash computed locally, and we have not yet compared the 2 in a CI run.

If the job refuses, the templates changed, so run the review job again and approve the new diff. If the revision did not change, the CI output is not repeatable, so stop and report both hashes.

To check that the deployed system answers after a production run, follow the [release checks](release-checks.md), which call the API.
