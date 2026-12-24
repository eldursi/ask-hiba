# Developer getting started

## Set up the machine

In order to work on the code, we need Node.js 24 or newer, pnpm at the version that `packageManager` in `package.json` pins, Python 3.11 or newer for the documentation build and CloudFormation linter, the AWS CLI and git. We run every command from the repository root in one zsh terminal, except the docs site, which runs in a second one.

1. Clone the repository and go into it. The repository address comes from the person who gave you access.

    ```bash
    git clone <REPO-URL>
    cd ask-hiba
    ```

2. Start the docs site, so that you can read these pages in a browser while you set up the rest. It needs only Python 3.11 or newer. `zensical serve` keeps running, so run it in a second terminal and open http://127.0.0.1:8000.

    ```bash
    python3 -m pip install -r requirements.txt
    zensical serve
    ```

3. Check the toolchain. The script prints a PASS or FAIL line per tool, with the fix under each FAIL.

    ```bash
    ./scripts/toolchain-check.sh
    ```

    On a fresh clone the `cdk` line fails until the next step installs it.

4. Install the packages.

    ```bash
    pnpm install --frozen-lockfile
    ```

    Run the toolchain check again. It must print no FAIL line.

`pnpm install` also turns on the pre-commit hook: its `prepare` script sets `core.hooksPath` to `scripts/git-hooks`. Before each commit the hook rebuilds the repo explorer and blocks the commit when the explorer's file map or the code tour is stale; [When you change something](when-you-change-something.md#update-the-repo-explorer-and-walkthrough-players) says how to fix that.

## Toolchain

We write the query Lambda, ingestion Lambdas, CDK stacks, scripts and Backstage plugins in TypeScript. Python runs Zensical and `cfn-lint`; `.python-version` and the CI image select Python 3.14, while the toolchain check accepts 3.11 or newer. CDK's Python 3.13 bucket deployment helper also runs for the optional docs site in the retrieval stack and in the dev ingestion stack, which seeds the sample corpus. The repository root and `frontend/` are independent pnpm install roots, each with its own manifest and frozen lock file. `requirements.txt` pins the Python tools with `==` and has no lock file.

??? example "The pnpm install roots"

    ```mermaid
    flowchart TD
      P["pnpm install roots"] --> R["package.json<br/>backend src/ and CDK infra/"]
      P --> F["frontend/package.json<br/>the 2 Backstage plugins"]
      F --> BF["backstage-plugin-ask-hiba<br/>frontend plugin"]
      F --> BB["backstage-plugin-ask-hiba-backend<br/>backend plugin"]
    ```

| Concern | Choice | Declared in |
|---|---|---|
| Release age | `minimumReleaseAge: 10080` (10080 minutes, 7 days) | `pnpm-workspace.yaml`, `frontend/pnpm-workspace.yaml` |
| Node | `node:24-bookworm` image in CI; `engines.node >= 24` in the frontend; the Node.js 24 runtime on every Lambda | `.gitlab-ci.yml`, `frontend/package.json`, the Lambda constructs |
| Linter and formatter | Biome (`@biomejs/biome`), formatting and linting both workspaces with 1 tool. The root config enables Biome's recommended bug-catching rules and enforces `noRestrictedImports` (banning AWS SDK and CDK imports in the core, the modules and the ingestion core); an architecture test covers the rest of the layering. `frontend/biome.json` extends `../biome.json` and adds `a11y` and React hook rules (`useExhaustiveDependencies`, `useHookAtTopLevel`) | `biome.json`, `frontend/biome.json` |
| CloudFormation linter | `cfn-lint` targeting `eu-west-1` across `default`, `configured` and `eval` CDK contexts (`W3005` ignored for CDK `DependsOn` + `GetAtt`) | `.cfnlintrc.yaml`, `requirements.txt`, `scripts/lint-cfn.mjs` |

[CI pipeline](ci-pipeline.md) lists the CI jobs. Run `pnpm run format` in the repository root or `frontend/` to format that workspace. The [dependency maintenance instructions](when-you-change-something.md#update-a-dependency) cover updates and the [Code reference](system/code.md#languages-and-dependency-constraints) records intentional version restrictions.

## Run the green checkpoint

In order to know that a change is complete, we run 3 commands one at a time, because the suite is not safe to run in parallel. None of them needs AWS credentials.

```bash
pnpm run check
pnpm run lint:cfn
zensical build --strict
```

`pnpm run check` runs Biome format check, the type check, Biome lint, the Mermaid diagram lint, the unit and architecture tests and the CDK synth. `pnpm run lint:cfn` synthesises the `default`, `configured` and `eval` CDK contexts and runs `cfn-lint` against `eu-west-1`. 3 checks cover documentation links: `zensical build --strict`, `tests/docs-site-links.test.ts` (menu, docs home and links from files outside `docs/`) and `tests/doc-cited-paths.test.ts` (cited paths). Read the test count of the test run and not only the exit code: "no tests" means a broken install, and `pnpm install --frozen-lockfile` fixes it.

For a change to `ingestion/`, `pnpm run test:coverage:ingestion` prints a line and branch coverage table. The target is 90 %; the config only reports coverage and enforces no threshold.

A change to the frontend also runs this line (or run `pnpm run check:all` from the repository root once `frontend/` is installed to run all checks in sequence):

```bash
(cd frontend && pnpm install --frozen-lockfile && pnpm run format:check && pnpm run lint && pnpm run typecheck && pnpm run test && pnpm run pack:check)
```

## Deploy a change to dev

In order to test a change on AWS, we deploy it to a dev account from the laptop with `./scripts/deploy-dev.sh`. Production deploys run only in CI, so a laptop deploys dev only.

- The first time, set up the dev account by following [Set up a new dev account](new-dev-account.md), which takes a fresh clone to a deployed system that answers questions about the sample pages.
- After that, follow [Update the dev account](deploy-dev-from-a-laptop.md) for each deploy. The script previews the change unless you give it `--deploy`.

## Block deploys from the agent shell

In order to stop a coding agent from deploying by any route except `./scripts/deploy-dev.sh`, add the hook `scripts/block-non-dev-deploy.sh` to Claude Code as a `PreToolUse` hook with the matcher `Bash`, whose command is `"$CLAUDE_PROJECT_DIR"/scripts/block-non-dev-deploy.sh`. The wiring lives in the `settings.json` of your local `.claude` folder, which git ignores, so each developer adds it once on their own machine.

The hook matches text: it blocks any command that contains the CDK deploy, a package script named `deploy` or `deploy:production`, `deploy-production.ts deploy`, `GITLAB_CI=` or `env=prod`. A search or a message that only names such a command is blocked too, so search for a shorter string. The hook does not see what a package script expands to, so it is a convenience: production protection stays in CI and IAM.

## How we work on a change

Work starts from a ticket, and its "Done when" list is the check that the work is complete. The workflow for a ticket and the rules that apply to every change are in `AGENTS.md` at the repository root. [Code](system/code.md#the-shape-of-the-code) explains the layers.

## Read the code and working rules

Once your machine and checks are green, follow these pages to navigate the codebase and keep docs and architecture rules in step with your change:

- Walk through a real document and question end to end in the [Code tour](system/code-tour.md), or browse every file in the [Repo explorer Files view](system/repo-explorer.html#repo) and follow the code on the [Code path map](system/repo-explorer.html#code-path-map).
- Look up modules and symbols by folder on [Code](system/code.md).
- Before editing or opening a commit, check [When you change something](when-you-change-something.md) for the docs and checks tied to your area.
