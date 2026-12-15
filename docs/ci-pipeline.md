# GitLab CI pipeline

> **Start page for the company account: `DEPLOYER.md` (repo root).** This page is the reference for each CI job, the production rules and the CI variables. The deploy steps are in `DEPLOYER.md` section 4.

CI (continuous integration) is a set of automatic checks that run on every change, and this page describes our GitLab CI pipeline.
The pipeline has **not run yet**. The repo remote is GitHub. The company GitLab project is named by the owner (`DEPLOYER.md`, owner answer 9).
This page states what the pipeline file defines. Only a real run can prove that the pipeline works.

Where it lives: the pipeline is `.gitlab-ci.yml` at the repo root.

## Job graph

The pipeline has 3 stages: `validate`, `review` and `deploy`.
They run in this order. The `validate` jobs need no AWS credentials, and they run at the same time.

| Job | Stage | Image | Runs | When |
|-----|-------|-------|------|------|
| `backend` | validate | `node:24` | `pnpm install --frozen-lockfile`, then `pnpm run check` (typecheck, lint, mermaid lint, vitest, `cdk synth`) | every branch pipeline |
| `eval-gate` | validate | `node:24` | `pnpm run eval:score` must exit 1 on the below-pass-mark fixture; if `EVAL_OBSERVATIONS` is set, it scores that file and fails below a pass mark | every branch pipeline |
| `documentation` | validate | `python:3.14` | `pip install -r requirements-docs.txt`, then `zensical build --clean --strict` | every branch pipeline |
| `frontend` | validate | `node:24` | in `frontend/`: install, `lint`, `typecheck`, `test`, `pack:check` (packs both Backstage plugin tarballs and checks they install alone) | every branch pipeline |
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

Where it lives: `tests/toolchain-pnpm.test.ts` and `tests/toolchain-version.test.ts` enforce the pins.
`tests/doc-drift.test.ts` requires `docs/RUNBOOK.md` to name every `validate` job, and `tests/ci-dependency-audit.test.ts` pins the `dependency-audit` job.

## Gates on the production jobs

Each rule below must pass before a production job can run. These 6 rules protect the 2 production jobs.

1. **`DEPLOYMENT_ENABLED`.** Both jobs exist only when `$DEPLOYMENT_ENABLED == "true"`. Otherwise the rule is `when: never`.
2. **Not on merge requests.** A merge request is a proposed change that waits for review. Both rules
   also require `$CI_PIPELINE_SOURCE != "merge_request_event"`.
3. **Manual approval.** Each job is `when: manual` with `allow_failure: false`. A person must click it, and the pipeline waits.
4. **Protected variable.** `DEPLOYMENT_ENABLED` must be a **protected** CI/CD variable, so only protected branches see it. This is a GitLab setting. The YAML cannot enforce it.
5. **Protected environment.** `deployment:production` uses `environment: production`. Protect that environment in GitLab.
6. **Review artifact.** The review job saves its result in a file called the review artifact.
   `deploy-production.ts` accepts only the revision, configuration hash, account and stacks that
   `deployment:review` recorded. It also refuses to run outside GitLab CI. The artifact holds a SHA-256
   hash of the synthesized CloudFormation templates (the `*.template.json` files that `cdk synth` writes).
   The deploy job synthesizes again and stops with "the synthesized templates differ from the reviewed
   templates" if the hash differs. Then run the review job again.

Open item: `deploy-production.ts` does not check `CI_COMMIT_REF_PROTECTED == "true"`. Rule 4 (the protected variable) covers this check.

## What the deployer must set

The deployer sets the items in the table.

| Item | Where | Notes |
|------|-------|-------|
| `DEPLOYMENT_ENABLED=true` | Settings > CI/CD > Variables, **protected** | Without it, no production job exists. |
| AWS identity | Protected variables or a role the job can assume | The YAML defines no `id_tokens` block and no role variable. The deployer supplies a short-lived identity: protected CI/CD variables, or a role the runner has. OIDC needs a YAML change: stop and report. Rights: `DEPLOYER.md`, section 2, check 7. |
| `EVAL_OBSERVATIONS` | Variable (optional) | Path of an observations file from a live run. Unset: `eval-gate` checks only that the check can fail. |
| `deployment/production.json` | In the repo | Must hold reviewed, non-placeholder facts. `DEPLOYER.md`, section 3, says how to fill it. |
| Runner | GitLab project | Docker executor with network access to `docker.io`, `registry.npmjs.org`, `awscli.amazonaws.com`, `deb.debian.org` (the deploy jobs run `apt-get`), and `pypi.org` with `files.pythonhosted.org` (the `documentation` job runs `pip install`). |

The project URL in the `.gitlab-ci.yml` header is a comment. It does not route anywhere, and GitLab ignores it. The deployer does not edit it.
A pipeline in the real project proves a CI run, and that comment does not.

## Run the same checks locally

First run `./scripts/toolchain-check.sh`. Then run the commands below, one at a time:

```bash
pnpm install --frozen-lockfile
pnpm run check                                        # job: backend (also runs the ingestion tests)
python3 -m pip install -r requirements-docs.txt
zensical build --strict                                # job: documentation
```

The `eval-gate` job runs `pnpm run eval:score` from the repository root against `eval/fixtures/evaluation_set.json`, `eval/fixtures/pass_marks.json` and `eval/fixtures/observations-below-pass-mark.json`. It expects exit code 1.
When `EVAL_OBSERVATIONS` is set, the job also scores that run (the variable holds a path from the repository root), and a below-mark score fails the validate stage and blocks deployment review.
This conflicts with D-213, which says evaluation scores block no release. The pipeline has not run in the destination project. Resolve the conflict before relying on either behaviour.

For the `dependency-audit` job, run `pnpm audit --prod --audit-level=high` in the repository root and again in `frontend/`.

For the frontend job, run `cd frontend && pnpm install --frozen-lockfile && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check`.

Do not run `deploy:production` locally. Do not set `GITLAB_CI` yourself.

## What only a real run proves

A local check cannot prove these points. Each one needs a real pipeline run.

- `corepack enable` works on `node:24` and `node:24-bookworm`, and Corepack downloads the pinned pnpm and accepts its hash.
- AWS CLI v2 installs on `node:24-bookworm` and the offline command check passes.
- `pnpm run check` and `cdk synth` pass on a clean runner, and the `frontend` build order holds.
- The protected variable, protected environment and manual approval behave as described.
- The AWS identity assumes the intended role and `deploy:review` sees the right account.
