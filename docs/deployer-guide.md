# Deployment guide: deploy HIBA to the production AWS account

The Owner configures HIBA, deploys it to the production AWS account and operates it there without changing any code, and an agent can assist the Owner. A Developer with a dev account follows [Update the dev account][dev-guide] instead, and never uses it for the production account. Once HIBA is live, the [alarm runbook][runbook] explains each alert.

<a id="prepare-deploy-and-hand-over"></a>
## Prepare, deploy and verify

We deploy to the production account only through the company GitLab pipeline, and a laptop deploys to a dev account only. Production already runs the legacy stacks `RagDocsStack`, `RagRetrievalStack` and `RagIngestionStack`; [Rebuild the production stacks under the service name][cutover] replaces them with the 2 stacks below. The 3 phases run in order.

1. [Prepare][prepare]: settle the [decisions][decisions], check the AWS account and produce a checked `deployment/production.json`.
2. [Deploy][deploy]: run `deployment:review`, approve the diff in writing, then run `deployment:production`.
3. [Verify and go live][hand-over]: verify the 2 created stacks, then open the service to Users.

The [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline] hold the values and rules behind these phases.

## What takes waiting time

Start these waits early. The figures below are AWS limits or our estimates, except that the review artifact expires after 1 day. No production run has measured the others, so record each one as [Checks to run after the rebuild][todo] lists.

| What you wait for | How long | Started at | Needed at |
|---|---|---|---|
| The Claude Marketplace subscription | Up to 15 minutes | [Prepare, Check the AWS account][prepare-account], step 2 | The same step, before the deploy |
| A Lambda concurrency quota increase | Set by AWS, no figure | [Prepare, Check the AWS account][prepare-account], step 6 | Before the first deploy |
| Short-lived CI credentials | Expire, so refresh them before each run of both jobs | [Deploy, The AWS identity][deploy-identity] | Every run of `deployment:review` and `deployment:production` |
| The review artifact | Expires 1 day after the review job ran | [Deploy, Run the deploy][deploy-run], step 4 | Step 7, which runs `deployment:production` |
| The cost tag | Up to 24 hours | [Verify, Activate the cost tag][cost-tag] | Every later deploy, and before Users get access |
| The first import of the documentation | Hours | [Verify, Run the first sync][first-sync] | Turning on the sync schedules and building the evaluation set |

## Who does what

A step that names no other person is the Owner's. You need these people for the steps that need rights you do not hold:

- A person with AWS admin rights runs the AWS actions that need admin access, such as the CDK bootstrap, the CI identity and the IAM roles, if you do not hold those rights yourself.
- A person with the Maintainer role in the company GitLab project sets up the runner, the project settings and the CI/CD variables.
- A person who can sign in to the AWS Organizations management account activates the cost tag.
- The source token holders create the GitLab or Confluence tokens and put them into AWS Secrets Manager after the deploy, if you do not hold those accounts yourself.
- The Backstage owner, the person who runs Backstage, installs the 2 HIBA plugins and gives Backstage the API URL.

The Owner settles the configuration values in Prepare, reviews and approves each deploy diff, runs the deploy and verification checks, and decides when Users get access.

An agent can prepare `deployment/production.json`, run read-only checks and draft evaluation candidates. An agent never does these, and a person does:

- settling the decisions in Prepare, including accepting unauthenticated API access in writing
- approving each deploy diff in writing and clicking `deployment:production`
- handling the source tokens, which an agent never reads, prints or stores
- approving the evaluation cases and the pass marks
- deciding when to open access

## What you can change and when to stop

You change only these things:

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

When a step says that we have not measured or checked something in the production account yet, such as a duration, you continue with the step and report what you observed, because that is not a reason to stop. [Checks to run after the rebuild][todo] lists every such item, with the tests that have not run there yet.

[dev-guide]: deploy-dev-from-a-laptop.md
[todo]: system/status-and-risks.md#checks-to-run-after-the-rebuild
[cutover]: deploy/rename-cutover.md
[runbook]: RUNBOOK.md
[home]: index.md
[prepare]: deploy/prepare.md
[decisions]: deploy/prepare.md#decisions-and-values-to-settle
[prepare-account]: deploy/prepare.md#check-the-aws-account
[deploy]: deploy/deploy.md
[deploy-identity]: deploy/deploy.md#the-aws-identity
[deploy-run]: deploy/deploy.md#run-the-deploy
[hand-over]: deploy/hand-over.md
[cost-tag]: deploy/hand-over.md#activate-the-cost-tag
[first-sync]: deploy/hand-over.md#run-the-first-sync
[config]: deploy/configuration-reference.md
[sources]: sources-and-tokens.md
[release-checks]: release-checks.md
[ci-pipeline]: ci-pipeline.md
