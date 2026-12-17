# Deployer guide: deploy HIBA to the company AWS account

This guide is for the Deployer, the person or agent who configures HIBA and deploys it to the company AWS account. You configure and deploy; you do not change code. A Developer with a dev account uses [Update the dev account][dev-guide] instead, and never for the company account. The Owner uses the [alarm runbook][runbook] after the hand-over, and every other page starts at the [docs home][home].

## What you can change

You change only these things:

- the values in `deployment/production.json`
- the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository: you create it in the company copy.
- the settings and CI/CD variables of the company GitLab project
- the AWS actions this guide lists

Never put a token in a file. Tokens go only into Secrets Manager, after the deploy.

## Stop and report when

Stop and report when anything else would need to change, and when:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap qualifier that this guide does not list.
- A check gives a result that this guide does not describe.
- The guide leaves you to guess, to ask, or to read code.

Report the page and the step, the exact command and its full output. Do not guess, and do not work around a refusal.

## The 3 phases

Do the phases in order. Each page is a numbered procedure with exact commands and a check after each step, and it ends with a link to the next.

1. [Prepare][prepare]. You ask the Owner the questions, check the AWS account, have the source tokens created, fill `deployment/production.json` and check it on your machine. Nothing in the account changes yet.
2. [Deploy][deploy]. You set up the company GitLab project, merge the file, run the review job, get the Owner's written yes on the diff and run the deploy job, until both stacks exist.
3. [Hand over][hand-over]. You put the tokens in, activate the cost tag, create the Owner's AWS role, run the first sync and check the answers, the alarms and the emails, then go through the release checks with the Owner.

The API has no authentication in its default mode, `none`, so anyone who learns its URL can read every indexed page. The first question in Prepare asks the Owner to accept that in writing, or to choose the mode `secret-header`.

## When you need them

- [When a deploy step fails][fails]: the cleanup after a failed first deploy, and each failure symptom with its fix.
- [Company evaluation set][evaluation]: the Evaluation set for the company pages and its first runs, after the first sync.

The reference pages behind the phases are the [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline].

<!-- Link targets for the reference-style links above. The docs site (docs/deployer-guide.md) redefines them from docs/. -->
[dev-guide]: docs/deploy-dev-from-a-laptop.md
[runbook]: docs/RUNBOOK.md
[home]: docs/index.md
[prepare]: docs/deploy/prepare.md
[deploy]: docs/deploy/deploy.md
[hand-over]: docs/deploy/hand-over.md
[fails]: docs/deploy/when-a-step-fails.md
[evaluation]: docs/deploy/company-evaluation-set.md
[config]: docs/deploy/configuration-reference.md
[sources]: docs/sources-and-tokens.md
[release-checks]: docs/release-checks.md
[ci-pipeline]: docs/ci-pipeline.md
