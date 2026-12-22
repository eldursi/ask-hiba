# Deployment guide: deploy HIBA to the company AWS account

HIBA (Home of Intelligent Business Answers) answers employees' questions in a chat inside Backstage, the company documentation website, from the GitLab and Confluence pages configured for import, with links to those pages.

To understand the terms we use, such as the Owner, a Refusal, the Daily question cap and the Spend stop, see the [glossary][glossary].

The Owner configures HIBA, deploys it to the company AWS account and operates it there without changing any code, and an agent can assist the Owner. A Developer with a dev account follows [Update the dev account][dev-guide] instead, and never uses it for the company account. Once HIBA is live, the [alarm runbook][runbook] explains each alert, and the [docs home][home] lists every other page.

<a id="prepare-deploy-and-hand-over"></a>
## Prepare, deploy and verify

In order to deploy HIBA, we work through 3 phases, one after the other, and each phase is a numbered procedure with a command and a check for every step. We deploy to the company account only through the company GitLab pipeline, and a laptop deploys to a dev account only.

1. [Prepare][prepare]: we settle the decisions, check the AWS account and produce a checked `deployment/production.json`. The first decision is about `apiProtection`. With `none`, anyone who learns the API URL can read every indexed page, and you accept that in writing. The other choice is `secret-header`. [Decisions and values to settle][decisions] shows how to decide. Prepare deploys no HIBA stack, but the account checks can run one-time prerequisites when they are missing: starting the Claude Marketplace subscription, running `cdk bootstrap`, or requesting a Lambda concurrency quota increase.
2. [Deploy][deploy]: we go from that file to 2 created stacks through the 2 manual jobs of the company GitLab pipeline. A person clicks `deployment:review`, which shows the diff and writes the review artifact. After a person approves the diff in writing, a person allowed on the `production` environment clicks `deployment:production`.
3. [Verify and go live][hand-over]: we go from the 2 created stacks to a verified service that you can open to Users.

To look up a value or a rule behind these phases, use the [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline].

## What takes waiting time

In order to plan the calendar, start these waits early. Each row says where the wait starts and where you need it. We have not measured any duration in the company account, except that the review artifact expires after 1 day.

| What you wait for | How long | Started at | Needed at |
|---|---|---|---|
| The Claude Marketplace subscription | Up to 15 minutes | [Prepare, Check the AWS account][prepare-account], step 2 | The same step, before the deploy |
| A Lambda concurrency quota increase | Set by AWS, no figure | [Prepare, Check the AWS account][prepare-account], step 6 | Before the first deploy |
| Short-lived CI credentials | Expire, so refresh them before each run of both jobs | [Deploy, The AWS identity][deploy-identity] | Every run of `deployment:review` and `deployment:production` |
| The review artifact | Expires 1 day after the review job ran | [Deploy, Run the deploy][deploy-run], step 4 | Step 7, which runs `deployment:production` |
| The cost tag | Up to 24 hours | [Verify, Activate the cost tag][cost-tag] | Every later deploy, and before Users get access |
| The first import of the pages | Hours | [Verify, Run the first sync][first-sync] | Turning on the sync schedules and building the evaluation set |

## The project cost-allocation tag

In order to let the budgets see what HIBA spends, CDK puts the tag `project=rag-system` on every HIBA resource. AWS Budgets and Cost Explorer can filter by a tag only after someone with billing access activates it in the Billing console, and in an AWS Organization that is the management account. Activation takes up to 24 hours and counts only the spend from that point on. Until the tag is active, the budget sees 0 USD and the Spend stop never fires, so the Daily question cap is the only limit.

AWS lists a tag only once tagged resources exist, so we activate it right after the first deploy. From then on the tag matters twice. Once the stacks exist, the review job refuses to write its artifact while it reads the tag as inactive, so every later deploy needs the tag. Users also get access only after the tag is active. The person who can sign in to the management account does the activation, as [Activate the cost tag][cost-tag] shows, so find out early who that person is in the company account.

## Who does what

Most steps belong to the Owner. Where a step needs rights that you do not hold, the page names the person who holds them, so a step that names no other person is the Owner's. You need these people:

- A person with AWS admin rights runs the AWS actions that need admin access, such as the CDK bootstrap, the CI identity and the IAM roles, if you do not hold those rights yourself.
- A person with the Maintainer role in the company GitLab project sets up the runner, the project settings and the CI/CD variables.
- A person who can sign in to the AWS Organizations management account activates the cost tag.
- The source token holders create the GitLab or Confluence tokens and put them into AWS Secrets Manager after the deploy, if you do not hold those accounts yourself.
- The Backstage owner, the person who runs Backstage, installs the 2 HIBA plugins and gives Backstage the API URL.

The Owner settles the configuration values in Prepare, reviews and approves each deploy diff, runs the deploy and verification checks, and decides when Users get access.

An agent that runs this guide can prepare `deployment/production.json`, run read-only checks and draft evaluation candidates. A person does the following, and an agent never does it:

- settling the decisions in Prepare, including accepting `apiProtection: none` in writing
- approving each deploy diff in writing and clicking `deployment:production`
- handling the source tokens, which an agent never reads, prints or stores
- approving the evaluation cases and the pass marks
- deciding when to open access

## What you can change and when to stop

In order to keep the deploy inside what this guide covers, you change only these things:

- the values in `deployment/production.json`
- the 2 company evaluation files, `eval/company/evaluation_set.json` and `eval/company/pass_marks.json`. The folder `eval/company/` does not exist in this repository, so you create it in the company copy, the copy of this repository in the company GitLab project that runs the pipeline.
- the settings and CI/CD variables of the company GitLab project
- the AWS actions this guide lists

Do not put a token in a file. Tokens go only into Secrets Manager, after the deploy.

You stop and report when anything else would need to change, and in these cases:

- A fix needs a change to code, tests, scripts, `.gitlab-ci.yml`, `cdk.json` or a document.
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap qualifier that this guide does not list.
- A check gives a result that this guide does not describe.
- A step lacks a value or a command that you need.

A permissions boundary is an IAM limit on what a role can do. A bootstrap qualifier is the short name that the CDK bootstrap stack puts in its role names, and the bootstrap check shows it.

When you stop, report the page and the step, the exact command and its full output. Do not guess, and do not work around a check that refuses.

When a step says that we have not measured or checked something in the company account yet, such as a duration, you continue with the step and report what you observed, because that is not a reason to stop.

## Later changes and failed deploys

In order to change HIBA after the first deploy, or to recover from a failed deploy, go to the page that fits the case.

- To deploy a new version, add a source or change the answer model, follow [Change a running system][change].
- After a failed first deploy, [When a deploy step fails][fails] gives the cleanup and each failure symptom with its fix.
- After the first sync, [Company evaluation set][evaluation] explains how to build the Evaluation set for the company pages and run it the first time.

[dev-guide]: deploy-dev-from-a-laptop.md
[runbook]: RUNBOOK.md
[home]: index.md
[glossary]: glossary.md
[prepare]: deploy/prepare.md
[decisions]: deploy/prepare.md#decisions-and-values-to-settle
[prepare-account]: deploy/prepare.md#check-the-aws-account
[deploy]: deploy/deploy.md
[deploy-identity]: deploy/deploy.md#the-aws-identity
[deploy-run]: deploy/deploy.md#run-the-deploy
[hand-over]: deploy/hand-over.md
[cost-tag]: deploy/hand-over.md#activate-the-cost-tag
[first-sync]: deploy/hand-over.md#run-the-first-sync
[change]: deploy/change-a-running-system.md
[fails]: deploy/when-a-step-fails.md
[evaluation]: deploy/company-evaluation-set.md
[config]: deploy/configuration-reference.md
[sources]: sources-and-tokens.md
[release-checks]: release-checks.md
[ci-pipeline]: ci-pipeline.md
