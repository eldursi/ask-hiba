# Production deployment configuration

`production.json` is the checked-in, non-secret configuration for the 2 production stacks, `RagIngestionStack` and `RagRetrievalStack`. The Owner fills it. These commands read it:

- `deploy:validate` checks its shape and makes no AWS call. It accepts the placeholders. It runs on your machine, and no CI job runs it.
- `deployment:review` runs `deploy:review`, which refuses the required placeholders and half-configured sources before it calls CDK, and records a hash of the file.
- `deployment:production` runs `deploy:production`, which accepts only the file, the revision, the account, the stacks and the templates that the review recorded.

Never put a credential in this directory: the parser refuses any key whose name contains `secret`, `token`, `password`, `credential` or `private key`. The parser is `parseDeploymentConfig` in `infra/deployment-config.ts`.

Every key, with its range and default, is in the configuration reference, `docs/deploy/configuration-reference.md`. The steps that fill the file start at the [deployment guide](../docs/deployer-guide.md). The CI jobs and their rules are in `docs/ci-pipeline.md`.
