# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions in Backstage, with citations from the GitLab Markdown and Confluence pages that we import.

## Start here

Read the [docs home](docs/index.md) for the system overview and guides by role. To install the tools, serve the docs locally and run the checks, follow [Developer getting started](docs/developer-getting-started.md).

The [overview illustrations](assets/ask-hiba-overview-illustrations/README.md) show 3 parts of HIBA as pictures: how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API runs in mode `none` by default, with no sign-in, which the owner accepted; the [API protection ADR](docs/adr/0020-the-api-is-public-unless-a-shared-secret-header-protects-it.md) gives the risk and the shared secret option.

## Repository layout

The [Code page](docs/system/code.md#what-each-folder-owns) says what each top-level folder owns, and the [repo explorer](docs/system/repo-explorer.html) explains every file.

## Developer setup

Follow [Developer getting started](docs/developer-getting-started.md) for machine setup, checks and formatting. For dependency updates and vendored assets, follow [When you change something](docs/when-you-change-something.md#update-a-dependency).

## Deploy and operate

- [Deployment guide](DEPLOYER.md) for the production account. Production deploys run only in GitLab CI, behind a manual approval.
- A dev account: the first time, [set up a new dev account](docs/new-dev-account.md); after that, [update the dev account](docs/deploy-dev-from-a-laptop.md). `./scripts/deploy-dev.sh` is the only laptop deploy path.
- [Release checks](docs/release-checks.md), with the points that must be checked before Users get access.
- [Alarms](docs/RUNBOOK.md) for what each alarm means, and [operations procedures](docs/operations.md) for the Spend stop, a sync by hand, rollback and teardown.
- [Backstage install](frontend/packages/backstage-plugin-rag/README.md).
- [When you change something](docs/when-you-change-something.md) for where a change goes and which pages and checks to update with it.

Stacks deploy to eu-west-1 only. Every deploy must name the answer model, as an `eu.` inference profile. The setting is `modelArn`.

## Documentation

Serve the docs locally with [the machine setup instructions](docs/developer-getting-started.md#set-up-the-machine). Open the repo explorer through the site so its links open the written pages.

To update the **repo explorer** (`docs/system/repo-explorer.html`), edit the source files under `scripts/repo-explorer/` (`map.json`, `code-path-map.json`, or `template.html`) and rebuild:

```bash
node scripts/repo-explorer/build.mjs
```

To update the step-by-step walkthrough players, edit `docs/javascripts/players.js` and `docs/stylesheets/players.css` directly (no build step is needed). For the step-by-step procedure to update the repo explorer or add walkthrough scenarios, read [Update the repo explorer and walkthrough players](docs/when-you-change-something.md#update-the-repo-explorer-and-walkthrough-players). To update the **AWS architecture** page (`docs/system/architecture.md`), edit that Markdown page directly.

To publish the docs site to the dev account, follow [Publish the docs site to dev](docs/deploy-dev-from-a-laptop.md#publish-the-docs-site-to-dev).
