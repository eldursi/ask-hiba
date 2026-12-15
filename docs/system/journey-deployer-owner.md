# Journey 3: The deployer and the owner

This page explains who decides, who deploys, and what must happen next.

- The Owner decides sources, cost limits, and risk.
- The Deployer changes the agreed settings and deploys. The Deployer does not change code.
- The Developer deploys to the dev account from a laptop. Production deploys only through GitLab CI.

> Warning: the company GitLab pipeline has not run yet. Only a company GitLab run can prove the production path.

## Production deployment

### Choose what the system can use

The Owner chooses each GitLab project or Confluence space. Every employee must already be able to read it.

After the Owner has chosen, the Deployer adds the source to the production settings file. To remove a project or space, the Deployer removes it from the same file and deploys the change. While the source keeps at least 1 other project or space, the next sync marks the removed one's documents for removal, and a successful Knowledge Base ingestion job removes their vectors. When the Deployer removes the last project or space of a source, the deployment has no sync steps for that source, so no sync marks its documents for removal. For urgent removal, follow the [urgent removal procedure](../RUNBOOK.md#withdrawn-content).

The Owner also sets the daily question cap, the monthly budget and the model, and the Deployer records these values in the same file.

### Check the change

The Deployer runs this check before a merge request:

```bash
pnpm run deploy:validate --config deployment/production.json
```

The check makes no AWS call. It refuses unknown keys, secrets, a wrong stack list and a non-EU model.

Another person then reviews the merge request, and GitLab runs the 5 validation jobs. Do not continue until every job is green.

### Review and deploy

The Deployer starts the review job and reads the full diff, and the Owner gives written approval.

The Deployer then starts the production job. It deploys only the reviewed revision and configuration. The first deploy takes about 15 to 30 minutes.

If either stack fails, read the first failed event. Stop and report the failure. Do not guess at a fix.

### Prove the service works

After a successful deploy:

1. The AWS administrator confirms the alert email.
2. The AWS administrator stores a token for each configured source in Secrets Manager.
3. The AWS administrator activates the `project` cost tag.
4. In `secret-header` mode, the AWS administrator and Backstage owner configure the shared secret.
   Follow [step 9 in the deployer guide](../deployer-guide.md#4-deploy-through-gitlab-ci).
5. The Deployer starts 1 sync.
6. The Deployer asks 1 question that an indexed page can answer.

An unused source secret can stay a placeholder.

The answer must have at least 1 citation and must not be refused. A first sync of a long source list takes longer, and nobody has measured how long.

The cost tag can take up to 24 hours to appear and up to 24 more hours to activate. Until the tag is active, the monthly budget cannot set the Spend stop.

## Development deployment

### Run the checks

The Developer runs:

```bash
AWS_PROFILE=<profile> ./scripts/deploy-dev.sh --checks
```

The command prints a PASS or FAIL line for each check. Follow the fix line for any FAIL, then run the command again.

### Preview the change

Next, the Developer previews what the deploy changes by running the script with no flag. It prints a CDK diff, and the diff must be read before deployment.

### Deploy to the dev account

The Developer runs:

```bash
./scripts/deploy-dev.sh --deploy
```

The Developer must approve the IAM prompt. The `--yes` option skips this prompt for a terminal-less agent. The script then prints a quick check, and the Developer runs it. The command deploys the 2 stacks to the dev account. It never deploys production from a laptop.

## Settings rules

The production settings file follows these rules.

| Setting | Rule |
|---|---|
| `dailyCap` | Use a positive number of questions per day. |
| `monthlyBudgetUsd` | Set at least `dailyCap` × 30 × 0.07. |
| `dailyBudgetUsd` | The daily alert budget. It does not stop spend. |
| `modelArn` | Use an `eu.` inference profile. Production must set it. |

## Where it lives

| What | Exact name |
|--|--|
| Production settings file | `deployment/production.json` |
| Review job | `deployment:review` |
| Production job | `deployment:production` |
| Dev deploy, skip the IAM prompt for a terminal-less agent | `--yes` option of `./scripts/deploy-dev.sh` |
| The 2 stacks | `RagIngestionStack` and `RagRetrievalStack` |

## Related pages

- [Deployer guide](../deployer-guide.md): the production checklist and the required settings.
- [GitLab CI pipeline](../ci-pipeline.md): the validation and deployment jobs.
- [Deploy from a laptop](../deploy-dev-from-a-laptop.md): the dev account steps.
- [System map](system-map.md): the current status and open work.
