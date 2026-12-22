# Developer getting started

In order to let a developer change HIBA from the first day, we set up the machine, run the checks that every change must pass, deploy to a dev account and then read the pages for the area we change. We run every command from the repository root, in one zsh terminal.

## Set up the machine

In order to work on the code, we need Node.js 24 or newer, pnpm at the version that `packageManager` in `package.json` pins, Python 3.11 or newer for the documentation build and CloudFormation linter, the AWS CLI and git. We clone the repository, then check the tools with one script that prints a PASS or FAIL line per tool, with the fix under each FAIL.

1. Clone the repository and go into it. The repository address comes from the person who gave you access.

    ```bash
    git clone <REPO-URL>
    cd rag-system
    ```

2. Check the toolchain.

    ```bash
    ./scripts/toolchain-check.sh
    ```

    On a fresh clone the `cdk` and python packages lines fail until the next step installs them.

3. Install the packages.

    ```bash
    pnpm install --frozen-lockfile
    python3 -m pip install -r requirements.txt
    ```

    Run the toolchain check again. It must print no FAIL line.

## Run the green checkpoint

In order to know that a change is complete, we run 3 commands, one at a time, because the suite is not safe to run in parallel. None of them needs AWS credentials.

```bash
pnpm run check
pnpm run lint:cfn
zensical build --strict
```

`pnpm run check` runs Biome format check, the type check, Biome lint, the Mermaid diagram lint, the unit and architecture tests and the CDK synth. `pnpm run lint:cfn` synthesises the `default`, `configured` and `protected-eval` CDK contexts and runs `cfn-lint` against `eu-west-1`. `zensical build --strict` is the only check of documentation links. Read the test count of the test run and not only the exit code: "no tests" means a broken install, and `pnpm install --frozen-lockfile` fixes it. `pnpm install` also installs the Git pre-commit hook, which rebuilds the repo explorer and blocks a commit when a new file has no entry in `scripts/repo-explorer/map.json` or the code tour cites a symbol that is gone.

A change to the frontend also runs this line (or run `pnpm run check:all` from the repository root once `frontend/` is installed to run all checks in sequence):

```bash
(cd frontend && pnpm install --frozen-lockfile && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

## Deploy a change to dev

In order to test a change on AWS, we deploy it to a dev account from the laptop with `./scripts/deploy-dev.sh`. Production deploys run only in CI, after a reviewed diff, so a laptop deploys dev only.

- The first time, set up the dev account by following [Set up a new dev account](new-dev-account.md), which takes a fresh clone to a deployed system that answers questions about the sample pages.
- After that, follow [Update the dev account](deploy-dev-from-a-laptop.md) for each deploy. The script previews the change unless you give it `--deploy`.

## Block deploys from the agent shell

In order to stop a coding agent from deploying by any route except `./scripts/deploy-dev.sh`, wire the hook `scripts/block-non-dev-deploy.sh` into Claude Code. The wiring lives in the local `settings.json` of your `.claude` folder, which git ignores, so each developer adds it once on their own machine:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "\"$CLAUDE_PROJECT_DIR\"/scripts/block-non-dev-deploy.sh"
          }
        ]
      }
    ]
  }
}
```

The hook matches text: it blocks any command that contains the CDK deploy, a package script named `deploy` or `deploy:production`, `deploy-production.ts deploy`, `GITLAB_CI=` or `env=prod`. A search or a message that only names such a command is blocked too, so search for a shorter string. The hook does not see what a package script expands to, so it is a convenience: production protection stays in CI and IAM.

## Read the code and working rules

Once your machine and checks are green, follow these pages to navigate the codebase and keep docs and architecture rules in step with your change:

- Walk through a real document and question end to end in the [Code tour](system/code-tour.md), or browse every file visually in the [Repo explorer](system/repo-explorer.html).
- Look up modules and symbols by folder on [Code](system/code.md).
- Before editing or opening a commit, check [When you change something](when-you-change-something.md) for the docs and checks tied to your area, and [Rules for developers and agents](agent-rules.md) for the repository rules.
