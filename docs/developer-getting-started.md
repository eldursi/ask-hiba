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

    On a fresh clone the `cdk`, documentation packages and `cfn-lint` packages lines fail until the next step installs them.

3. Install the packages.

    ```bash
    pnpm install --frozen-lockfile
    python3 -m pip install -r requirements-docs.txt
    python3 -m pip install -r requirements-cfn.txt
    ```

    Run the toolchain check again. It must print no FAIL line.

## Run the green checkpoint

In order to know that a change is complete, we run 3 commands, one at a time, because the suite is not safe to run in parallel. None of them needs AWS credentials.

```bash
pnpm run check
pnpm run lint:cfn
zensical build --strict
```

`pnpm run check` runs Biome format check, the type check, Biome lint (including the arrow-function GritQL rule), the Mermaid diagram lint, the unit and architecture tests and the CDK synth. `pnpm run lint:cfn` synthesizes the `default`, `configured` and `protected-eval` CDK contexts and runs `cfn-lint` against `eu-west-1`. `zensical build --strict` is the only check of documentation links. Read the test count of the test run and not only the exit code: "no tests" means a broken install, and `pnpm install --frozen-lockfile` fixes it.

A change to the frontend also runs this line:

```bash
(cd frontend && pnpm install --frozen-lockfile && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

## Deploy a change to dev

In order to test a change on AWS, we deploy it to a dev account from the laptop with `./scripts/deploy-dev.sh`. Production deploys run only in CI, after a reviewed diff, so a laptop deploys dev only.

- The first time, set up the dev account by following [Set up a new dev account](new-dev-account.md), which takes a fresh clone to a deployed system that answers questions about the sample pages.
- After that, follow [Update the dev account](deploy-dev-from-a-laptop.md) for each deploy. The script previews the change unless you give it `--deploy`.

## Read the code and working rules

Once your machine and checks are green, follow these pages to navigate the codebase and keep docs and architecture rules in step with your change:

- Walk through a real document and question end to end in the [Code tour](system/code-tour.md), or browse every file visually in the [Repo explorer](system/repo-explorer.html).
- Look up modules and symbols by folder on [Code](system/code.md).
- Before editing or opening a commit, check [When you change something](when-you-change-something.md) for the docs and checks tied to your area, and [Rules for developers and agents](agent-rules.md) for the repository rules.
