# Deployer guide: deploy HIBA to the company AWS account

HIBA is the internal question-answering service: an employee asks a question in the Backstage chat, and HIBA answers from the GitLab and Confluence pages configured for import, with links to those pages. This guide is for the Deployer, the person or agent who configures HIBA and deploys it to the company AWS account. You configure and deploy; you do not change code. A Developer with a dev account uses [Update the dev account][dev-guide] instead, and never for the company account. The Owner uses the [alarm runbook][runbook] after the hand-over, and every other page starts at the [docs home][home].

## Words this guide uses

The pages of this guide write some words with a capital letter, such as the Owner, a User, a Refusal, the Daily question cap and the Spend stop, because each one has 1 meaning in this project. The [glossary][glossary] defines them, including the Backstage owner, who runs Backstage, the company's documentation website, and the cost guard.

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
- The account requires a tag, a name prefix, a KMS key, a permissions boundary or a bootstrap qualifier that this guide does not list.
- A check gives a result that this guide does not describe.
- The guide leaves you to guess, to ask, or to read code.

Report the page and the step, the exact command and its full output. Do not guess, and do not work around a refusal.

A `[VERIFY]` marker on a page marks a claim that nobody has measured in the company account yet, such as a duration. It is not a reason to stop: carry on with the step, and report what you observed for that claim.

## Who does what

Most steps are yours. The pages name a different person where a step needs rights you do not have:

- The Owner answers the questions in Prepare, gives the written yes on each deploy diff, and decides when Users get access.
- The person with AWS admin rights runs the AWS actions that need them, such as the CDK bootstrap, the CI identity and the Owner's AWS role.
- The people the Owner names in Prepare create the source tokens and put them into AWS after the deploy.
- The Backstage owner installs the 2 HIBA plugins in Backstage and gives Backstage the API URL.

A step that names no person is the Deployer's, unless the Owner names someone else.

## The 3 phases

Do the phases in order. Each page is a numbered procedure with exact commands and a check after each step, and it ends with a link to the next.

1. [Prepare][prepare]: from the first message to the Owner to a checked `deployment/production.json`. Nothing in the account changes yet.
2. [Deploy][deploy]: from that file to 2 created stacks, through the review and deploy jobs of the company GitLab pipeline.
3. [Hand over][hand-over]: from 2 created stacks to a service that the Owner can open to Users.

The API has no authentication in its default mode, `none`, so anyone who learns its URL can read every indexed page. The first question in Prepare asks the Owner to accept that in writing, or to choose the mode `secret-header`.

## When you need them

- [Add a project or a space][deploy-add]: the steps for a source after the first deploy.
- [Change the chat model][deploy-model]: the steps to move the answer model to another model.
- [When a deploy step fails][fails]: the cleanup after a failed first deploy, and each failure symptom with its fix.
- [Company evaluation set][evaluation]: the Evaluation set for the company pages and its first runs, after the first sync.

The reference pages behind the phases are the [configuration reference][config], [sources and tokens][sources], the [release checks][release-checks] and the [GitLab CI pipeline][ci-pipeline].

## Related pages

- [1. Prepare][prepare]: the first phase, where every deploy starts.
- [Alarms][runbook]: the first action for each alarm after the hand-over.
- [Release checks][release-checks]: the checks that must pass before access opens.

<!-- Link targets for the reference-style links above. The docs site (docs/deployer-guide.md) redefines them from docs/. -->
[dev-guide]: docs/deploy-dev-from-a-laptop.md
[runbook]: docs/RUNBOOK.md
[home]: docs/index.md
[glossary]: GLOSSARY.md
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
