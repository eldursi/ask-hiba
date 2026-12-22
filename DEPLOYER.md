# Deployment guide: deploy HIBA to the company AWS account

HIBA (Home of Intelligent Business Answers) answers employees' questions in a chat inside Backstage, the company documentation website, from the GitLab and Confluence pages configured for import, with links to those pages.

To understand the terms we use, such as the Owner, a Refusal, the Daily question cap and the Spend stop, see the [glossary][glossary].

This guide is for the Owner, who configures, deploys and operates HIBA in the company AWS account, or an agent assisting the Owner. On this path you configure and deploy; you do not change code. A Developer with a dev account uses [Update the dev account][dev-guide] instead, and never for the company account. Once HIBA is live, use the [alarm runbook][runbook] for alerts, and start at the [docs home][home] for every other page.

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

Most steps belong to the Owner. The pages name another person only where a step needs rights you do not hold:

- The Owner settles the configuration values in Prepare, reviews and approves each deploy diff (`deployment:review`), runs the deploy and verification checks, and decides when Users get access.
- When an agent runs this guide, the agent may prepare `deployment/production.json`, run read-only checks and draft evaluation candidates, but a person must settle the 11 items in Prepare (including accepting `apiProtection: none` in writing), approve each deploy diff in writing, click `deployment:production`, handle source tokens (an agent never reads, prints or stores a token), approve evaluation cases and pass marks, and decide when to open access.
- A person with AWS admin rights runs any AWS actions that need admin access (such as the CDK bootstrap, the CI identity and IAM roles) if you do not hold those rights yourself.
- Source token holders create the GitLab or Confluence tokens and put them into AWS Secrets Manager after the deploy if you do not hold those accounts yourself.
- The Backstage owner, the person who runs Backstage, installs the 2 HIBA plugins and gives Backstage the API URL.

A step that names no other person is the Owner's.

<a id="prepare-deploy-and-hand-over"></a>
## Prepare, deploy and verify

In order to deploy HIBA, you work through 3 phases, one after the other. Each phase is a numbered procedure with the command and a check for each step.

1. [Prepare][prepare]: settle the settings, check the AWS account and produce a checked `deployment/production.json`. Prepare deploys no HIBA stack, though the account checks can perform one-time prerequisites when absent (starting the Claude Marketplace subscription, running `cdk bootstrap`, or requesting a Lambda concurrency quota increase).
2. [Deploy][deploy]: from that file to 2 created stacks, through the review and deploy jobs of the company GitLab pipeline.
3. [Verify and go live][hand-over]: from 2 created stacks to a verified service that you can open to Users.

The API has no authentication in its default mode, `none`, so anyone who learns its URL can read every indexed page. The first decision in Prepare is whether to accept that in writing or choose `secret-header`.

The reference pages behind the phases are the [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline].

## The project cost-allocation tag

CDK puts the tag `project=rag-system` on every HIBA resource. AWS Budgets and Cost Explorer can only filter by a tag after someone with billing access activates it in the Billing console. In an AWS Organization, that is usually the management account. Activation takes up to 24 hours and only counts spend from that point on. Until the tag is active, the budget sees 0 USD and the Spend stop never fires, so the Daily question cap is the only limit. The question for you is who activates it in the company account.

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
