# GitLab CI pipeline

CI (continuous integration) is a set of automatic checks that run on every change, and this page describes our GitLab CI pipeline: each job, the rules of the 2 production jobs, and what only a real run can prove. The repository remote is GitHub, and the Owner names the company GitLab project that runs the pipeline. This page states what the pipeline file defines. The Deployer sets the project, the runner and the CI/CD variables as [2. Deploy](deploy/deploy.md#set-up-the-gitlab-project) describes.

The pipeline is `.gitlab-ci.yml` at the repository root.

## Job graph

The pipeline has 3 stages: `validate`, `review` and `deploy`.
They run in this order. The `validate` jobs need no AWS credentials, and they run at the same time.

| Job | Stage | Image | Runs | When |
|-----|-------|-------|------|------|
| `backend` | validate | `node:24` | `pnpm install --frozen-lockfile`, then `pnpm run check` (typecheck, lint, mermaid lint, vitest, `cdk synth`) | every branch pipeline |
| `eval-gate` | validate | `node:24` | `pnpm run eval:score` must exit 1 on the below-pass-mark fixture; if `EVAL_OBSERVATIONS` is set, it scores that file and reports the result; the score blocks nothing | every branch pipeline |
| `documentation` | validate | `python:3.14` | `python -m pip install -r requirements-docs.txt`, then `zensical build --clean --strict` | every branch pipeline |
| `frontend` | validate | `node:24` | in `frontend/`: install, `lint`, `typecheck`, `test`, `pack:check` (packs both Backstage plugin tarballs and fails if one imports something it does not declare or ship) | every branch pipeline |
| `dependency-audit` | validate | `node:24` | `pnpm audit --prod --audit-level=high` in the repository root, then the same in `frontend/`; fails on any high or critical advisory in production dependencies | every branch pipeline |
| `deployment:review` | review | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:review`; writes `deployment-review.json` | manual, with the production rules (below) |
| `deployment:production` | deploy | `node:24-bookworm` | installs AWS CLI v2 and pnpm, then `pnpm run deploy:production` with the review artifact | manual, with the production rules (below), needs `deployment:review` |

The file also holds 2 shared snippets. Jobs reuse them with `!reference`:

- `.pnpm-setup` activates pnpm, the package manager that installs the project's dependencies, with Corepack
  (the tool included with Node 24 that downloads the pinned package manager). `packageManager` in
  `package.json` names the exact version and its sha512 hash. Corepack refuses a download that does not match
  the hash, and no downloaded script runs in a shell.
- `.awscli-v2-setup` installs AWS CLI v2 (the AWS command-line tool) from the official zip. It then
  checks, without network access, that the `bedrock` and `s3vectors` commands exist.

The image tags follow the version pins.
Node is pinned by `.nvmrc` (24) and Python by `.python-version` (3.14, the CI image). The docs builder itself needs Python 3.11 or newer, and the toolchain check accepts any of those.

| Test | What it pins |
|---|---|
| `tests/toolchain-pnpm.test.ts`, `tests/toolchain-version.test.ts` | The version pins |
| `tests/doc-drift.test.ts` | That this page names every `validate` job |
| `tests/ci-dependency-audit.test.ts` | The `dependency-audit` job |

## Rules for the production jobs

Each of these 6 rules must pass before a production job can run.

1. `DEPLOYMENT_ENABLED`. Both jobs exist only when `$DEPLOYMENT_ENABLED == "true"`. Otherwise the rule is `when: never`.
2. Not on merge requests. A merge request is a proposed change that waits for review. Both rules
   also require `$CI_PIPELINE_SOURCE != "merge_request_event"`.
3. Manual approval. Each job is `when: manual` with `allow_failure: false`. A person must click it, and the pipeline waits.
4. Protected variable. `DEPLOYMENT_ENABLED` must be a protected CI/CD variable, so only protected branches see it. This is a GitLab setting. The YAML cannot enforce it.
5. Protected environment. `deployment:production` uses `environment: production`. Protect that environment in GitLab.
6. Review artifact. The review job saves its result in a file called the review artifact.
   `deploy-production.ts` accepts only the revision, configuration hash, account and stacks that
   `deployment:review` recorded. It also refuses to run outside GitLab CI. The artifact holds a SHA-256
   hash of the synthesized CloudFormation templates (the `*.template.json` files that `cdk synth` writes).
   The deploy job synthesizes again and stops with "the synthesized templates differ from the reviewed
   templates" if the hash differs. Then run the review job again.

`deploy-production.ts` does not read `CI_COMMIT_REF_PROTECTED`. Rule 4 keeps the deploy jobs off unprotected branches.

## The project and its variables

The pipeline file cannot set the runner, the protected branch, the protected environment or the CI/CD variables, so the Deployer sets them in the company GitLab project. The list, with the runner's network hosts and the rights of the AWS identity, is in [2. Deploy](deploy/deploy.md#set-up-the-gitlab-project). The header of `.gitlab-ci.yml` says that the destination project is still a placeholder. It is a comment, GitLab ignores it, and the Deployer does not edit it.

## Run the same checks locally

The `backend` job runs `pnpm run check`, which also runs the ingestion tests, and the `documentation` job runs `zensical build --strict` after `python -m pip install --disable-pip-version-check -r requirements-docs.txt`. The "Commands" section of the [rules for developers and agents](agent-rules.md#commands) gives the toolchain check and these 2 commands in the order we run them on a laptop.

The `eval-gate` job runs `pnpm run eval:score` from the repository root against `eval/fixtures/evaluation_set.json`, `eval/fixtures/pass_marks.json` and `eval/fixtures/observations-below-pass-mark.json`. It expects exit code 1.
When `EVAL_OBSERVATIONS` is set, the job also scores that run (the variable holds a path from the repository root). The job prints that the run scored below its pass marks or was inconclusive, and it blocks nothing. With the variable unset, the job scores nothing live.

`deploy:validate` makes no AWS call. No CI job runs it, so run it on your machine before you push. The job `deployment:review` runs `deploy:review`:

```bash
pnpm run deploy:validate --config deployment/production.json
pnpm run deploy:review --config deployment/production.json --review-output deployment-review.json
```

The `deploy:review` command checks the live STS account before `cdk diff`. It then records the revision, the configuration hash and a hash of the synthesized templates. The deploy command accepts only that same revision, hash, account and the same 2 stacks.

The `dependency-audit` and `frontend` jobs run the commands in the job table above, in the repository root and in `frontend/`.

The production command, `pnpm run deploy:production --config deployment/production.json --review-input deployment-review.json`, runs only inside the protected manual GitLab job.

Do not run the production command locally, and do not set `GITLAB_CI` yourself. Setting it makes the command run `cdk deploy` with approval prompts off, and without the job nothing approves it.

## What only a real run proves

A local check cannot prove these points, so each one needs a real pipeline run in the company project. The deploy jobs run only in GitLab CI and never from a laptop, so nothing detects a fault in the production path before its first run. We track this as a high-severity design gap that the first run must close before go-live, and [Status and risks](system/status-and-risks.md) records whether that run has happened.

- `corepack enable` works on `node:24` and `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check` and `cdk synth` pass on a clean runner, and the `frontend` build order holds.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.

The 3 checks below read the first real run. Run them in the pipeline itself.

### CI-1: the pipeline installs pnpm through Corepack

Corepack checks the sha512 hash of the `packageManager` pin, so no downloaded script runs in a shell. A test, `tests/toolchain-pnpm.test.ts`, requires the hash and forbids piping a downloaded installer to a shell in CI.

Read the install step in the log of the pipeline run.

Expect the pnpm version from Corepack, `12.11.2`, which is the `packageManager` pin in `package.json`, and no `get.pnpm.io` download.

If it fails: a Corepack hash error means the pinned hash does not match. Stop and report, because `package.json` would need a change.

### CI-2: the review job writes the template hash

Open the review job artifact `deployment-review.json`.

Expect the key `templatesSha256` with 64 hex characters.

If it fails: without the key, the job ran an old revision. Run `deployment:review` again.

### CI-3: the deploy job passes the hash check

Run the deploy job after the review job, on the same revision.

Expect the hash check to pass: the job does not print "the synthesized templates differ from the reviewed templates". The hash in CI matches the local hash [VERIFY: needs a CI run].

If it fails: a refusal means the templates changed, so run the review job again and approve the new diff. A refusal on an unchanged revision means that the CI output is not repeatable. Stop and report with both hashes.

The checks that follow a deploy are in the [release checks](release-checks.md).

## Related pages

- [2. Deploy](deploy/deploy.md): the GitLab project and the deploy.
- [Release checks](release-checks.md): the checks that call the API after a deploy.
- [Deployer guide](deployer-guide.md): the entry page of Deploy.

All pages: [docs home](index.md).
