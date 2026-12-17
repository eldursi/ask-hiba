# Deployer guide: deploy HIBA to the company AWS account

HIBA is the internal question-answering service: an employee asks a question in the Backstage chat, and HIBA answers from the GitLab and Confluence pages configured for import, with links to those pages. In order to deploy HIBA to the company AWS account, the Deployer, the person or agent who configures and deploys it, follows 3 phases without changing any code. A Developer with a dev account uses [Update the dev account][dev-guide] instead, because that guide is never for the company account. After the hand-over, the Owner uses the [alarm runbook][runbook] to see what each alarm means. To find any other page, start at the [docs home][home].

To understand the terms we use, such as the Owner, a Refusal, the Daily question cap and the Spend stop, see the [glossary][glossary].

## What you can change

You change only these things:

- the values in `deployment/production.json`
- the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository: you create it in the company copy, the copy of this repository in the company GitLab project that runs the pipeline.
- the settings and CI/CD variables of the company GitLab project
- the AWS actions this guide lists

Never put a token in a file. Tokens go only into AWS Secrets Manager, the AWS service that stores secrets, after the deploy.

## When to stop and report

In order to avoid a change nobody has approved, stop and report when anything else would need to change, and in these cases:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap qualifier that this guide does not list.
- A check gives a result that this guide does not describe.
- The guide leaves you to guess, to ask, or to read code.

Report the page and the step, the exact command and its full output. Do not guess, and do not work around a refusal.

When a page marks a claim with `[VERIFY]`, nobody has measured it yet in the company account, for example a duration. It is not a reason to stop: carry on with the step, and report what you observed for that claim.

## Who does what

Most steps are yours. The pages name a different person where a step needs rights you do not have:

- The Owner answers the questions in Prepare, gives the written yes on each deploy diff, and decides when Users get access.
- The person with AWS admin rights runs the AWS actions that need them, such as the CDK bootstrap, which prepares the account for CDK deploys, the CI identity, and the Owner's AWS role, the role the Owner signs in with.
- The people the Owner names in Prepare create the source tokens and put them into AWS after the deploy.
- After the deploy, the Backstage owner, the person who runs Backstage, the company documentation website, installs the 2 HIBA plugins in Backstage and gives Backstage the API URL, so Users can reach HIBA.

A step that names no person is the Deployer's, unless the Owner names someone else.

## Prepare, deploy and hand over

In order to deploy HIBA, we work through 3 phases in order. Each phase is a numbered procedure with the command and a check for each step.

1. [Prepare][prepare]: from the first message to the Owner to a checked `deployment/production.json`. Nothing in the account changes yet.
2. [Deploy][deploy]: from that file to 2 created stacks, through the review and deploy jobs of the company GitLab pipeline.
3. [Hand over][hand-over]: from 2 created stacks to a service that the Owner can open to Users.

## Who controls access to the API

In order to control who can call the API, we run it in 1 of 2 protection modes. The API has no authentication in its default mode, `none`, so anyone who learns its URL can read every indexed page. The first question in Prepare asks the Owner to accept that in writing, or to choose the mode `secret-header`.

## Tasks after the first deploy

In order to change HIBA after the first deploy, use these pages.

- [Add a project or a space][deploy-add]: the steps for a source after the first deploy.
- [Change the chat model][deploy-model]: the steps to move the answer model to another model.
- [When a deploy step fails][fails]: the cleanup after a failed first deploy, and each failure symptom with its fix.
- [Company evaluation set][evaluation]: the Evaluation set for the company pages and its first runs, after the first sync.

To look up every setting in `deployment/production.json`, see the [configuration reference][config]. To see who creates each token and where it goes, see [sources and tokens][sources]. To see the checks that must pass before access opens, see the [release checks][release-checks]. To see how the pipeline runs a deploy, see the [GitLab CI pipeline][ci-pipeline].

<!-- Link targets for the reference-style links above. The docs site (docs/deployer-guide.md) redefines them from docs/. -->
[dev-guide]: docs/deploy-dev-from-a-laptop.md
[runbook]: docs/RUNBOOK.md
[home]: docs/index.md
[glossary]: docs/glossary.md
[prepare]: docs/deploy/prepare.md
[deploy]: docs/deploy/deploy.md
[hand-over]: docs/deploy/hand-over.md
[deploy-add]: docs/deploy/deploy.md#add-a-project-or-a-space
[deploy-model]: docs/deploy/deploy.md#change-the-chat-model
[fails]: docs/deploy/when-a-step-fails.md
[evaluation]: docs/deploy/company-evaluation-set.md
[config]: docs/deploy/configuration-reference.md
[sources]: docs/sources-and-tokens.md
[release-checks]: docs/release-checks.md
[ci-pipeline]: docs/ci-pipeline.md
