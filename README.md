# Home of Intelligent Business Answers (HIBA)

HIBA answers employees' questions in Backstage, with citations from the GitLab Markdown and Confluence pages that we import.

## Start here

- [Docs home](docs/index.md): the system overview and guides by role.
- [Developer getting started](docs/developer-getting-started.md): install the tools, serve the docs locally and run the checks.
- [Deployment guide](DEPLOYER.md): the production account.
- [Code page](docs/system/code.md#what-each-folder-owns) and [repo explorer](docs/system/repo-explorer.html): what each folder and file does.
- [Overview illustrations](assets/ask-hiba-overview-illustrations/README.md): how changed documents reach the index, how an answer finds and cites its passages, and how the grounding check works.

## Who can call HIBA

The query API accepts requests without credentials. The [API authentication ADR](docs/adr/0020-api-authentication-is-deferred.md) describes the access risks and the separate authentication ticket.

## Change and operate

- [When you change something](docs/when-you-change-something.md) lists where a change goes and which pages and checks to update with it, including [dependency updates](docs/when-you-change-something.md#update-a-dependency) and the [repo explorer and walkthrough players](docs/when-you-change-something.md#update-the-repo-explorer-and-walkthrough-players).
- Production deploys run only in GitLab CI, behind a manual approval. For a dev account, [set up a new dev account](docs/new-dev-account.md) first and then [update the dev account](docs/deploy-dev-from-a-laptop.md); `./scripts/deploy-dev.sh` is the only laptop deploy path. To publish the docs site to dev, see [Publish the docs site to dev](docs/deploy-dev-from-a-laptop.md#publish-the-docs-site-to-dev).
- [Release checks](docs/release-checks.md) lists the points to check before Users get access.
- [Alarms](docs/RUNBOOK.md) and [operations procedures](docs/operations.md) cover the Spend stop and a sync by hand, and the procedures to [roll back, recover and delete](docs/operations-change-and-recover.md) cover rollback and teardown.
- [Backstage install](frontend/packages/backstage-plugin-ask-hiba/README.md).
