# Deployer guide: deploy HIBA to the company AWS account

HIBA (Home of Intelligent Business Answers) answers employees' questions in a chat inside Backstage, the company documentation website, from the GitLab and Confluence pages configured for import, with links to those pages.

To understand the terms we use, such as the Owner, a Refusal, the Daily question cap and the Spend stop, see the [glossary][glossary].

This guide is for the Deployer, the person or agent who configures HIBA and deploys it to the company AWS account. You configure and deploy; you do not change code. A Developer with a dev account uses [Update the dev account][dev-guide] instead, and never for the company account. The Owner uses the [alarm runbook][runbook] after the hand-over, and every other page starts at the [docs home][home].

## What you can change

You change only these things:

- the values in `deployment/production.json`
- the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository: you create it in the company copy, the copy of this repository in the company GitLab project that runs the pipeline.
- the settings and CI/CD variables of the company GitLab project
- the AWS actions this guide lists

Never put a token in a file. Tokens go only into Secrets Manager, after the deploy.

## Stop and report when

Stop and report when anything else would need to change, and when:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary (an IAM limit on what a role can do) or a bootstrap qualifier (the short name that the CDK bootstrap stack puts in its role names, shown by the bootstrap check) that this guide does not list.
- A check gives a result that this guide does not describe.
- The guide leaves you to guess, to ask, or to read code.

Report the page and the step, the exact command and its full output. Do not guess, and do not work around a refusal.

When a step says that we have not measured or checked something in the company account yet, such as a duration, it is not a reason to stop: carry on with the step, and report what you observed.

## Who does what

Most steps are yours. The pages name a different person where a step needs rights you do not have:

- The Owner answers the questions in Prepare, gives the written yes on each deploy diff (the diff that `deployment:review` shows), and decides when Users get access.
- The person with AWS admin rights runs the AWS actions that need them, such as the CDK bootstrap, the CI identity (the AWS identity that the GitLab pipeline uses) and the Owner's AWS role.
- The people the Owner names in Prepare create the source tokens and put them into AWS after the deploy.
- The Backstage owner, the person who runs Backstage, installs the 2 HIBA plugins and gives Backstage the API URL.

A step that names no person is the Deployer's, unless the Owner names someone else.

## Prepare, deploy and hand over

In order to deploy HIBA, you work through 3 phases, one after the other. Each phase is a numbered procedure with the command and a check for each step.

1. [Prepare][prepare]: from the first message to the Owner to a checked `deployment/production.json`. Prepare deploys no HIBA stack, though the account checks can perform one-time prerequisites when absent (starting the Claude Marketplace subscription, running `cdk bootstrap`, or requesting a Lambda concurrency quota increase).
2. [Deploy][deploy]: from that file to 2 created stacks, through the review and deploy jobs of the company GitLab pipeline.
3. [Hand over][hand-over]: from 2 created stacks to a service that the Owner can open to Users.

The API has no authentication in its default mode, `none`, so anyone who learns its URL can read every indexed page. The first question in Prepare asks the Owner to accept that in writing, or to choose the mode `secret-header`.

The reference pages behind the phases are the [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline].

## When you need them

To change HIBA later, or to recover from a failed deploy, use these pages.

- To add a source after the first deploy, follow [Add a project or a space][deploy-add].
- To move the answer model to another model, follow [Change the chat model][deploy-model].
- After a failed first deploy, [When a deploy step fails][fails] gives the cleanup, and each failure symptom with its fix.
- After the first sync, [Company evaluation set][evaluation] covers the Evaluation set for the company pages and its first runs.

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
