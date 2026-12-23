# infra/ - CDK infrastructure rules

Stack layout, AWS resources, alarms and scripts → `../docs/system/code.md`, `../docs/system/aws-resources.md`, `../docs/when-you-change-something.md`, `../docs/RUNBOOK.md`.

## Rules

- **Query Lambda settings:** Add new settings in `../contracts/query-settings.ts` (+ valid/bad samples in `../contracts/query-settings.test.ts`), consume `settings.<key>` in `../src/compose.ts` or the construct, and register production keys in `deployment-config.ts` and `../docs/deploy/configuration-reference.md`.
- **Region & reranker:** Call `assertEuWest1` (`region.ts`) in every stack. Validate `rerankerModelArn` through `parseRerankerModelArn` (`config.ts`, `eu-central-1` foundation model only) and grant `bedrock:Rerank` on `*` only when set.
- **Alarms:** Set `TreatMissingData.BREACHING` on silence alarms (`constructs/ops-alarm.ts`), use `logEventAlarm` for literal log terms, and update `../tests/architecture/alarm-names.architecture.test.ts` and `../docs/RUNBOOK.md` when adding or renaming alarms.
- **Test placement:** Keep single-construct tests co-located as `<file>.test.ts`; put whole-stack and architecture tests in `../tests/`.

## Gotchas

- **Stateful construct IDs:** Preserve construct IDs on stateful resources so CloudFormation keeps logical IDs instead of replacing resources.
- **Custom resources:**
  - `GroundingGuardrail` (`constructs/query-guardrails.ts`) must send the full policy including `tierConfig` on every update, or AWS resets the tier to Classic.
  - `TextSearchConfig` (`constructs/s3-vectors-kb-construct.ts`) configures `AMAZON_BEDROCK_TEXT` full-text search via `UpdateMetadataConfiguration` because the CloudFormation update handler fails.
- **Guardrail versioning & fallback:** Let `ioGuardrailVersionDescription` own `GuardrailVersion` `Description` (it fingerprints `OUTPUT_PII_ENTITIES` — keeping `NAME`, `EMAIL`, `PHONE` and `USERNAME` out — filter strengths and both blocked messages). Keep `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` (`../contracts/runtime-constants.ts`) as the single source of the blocked-input text: `constructs/query-guardrails.ts` and `src/implementations/bedrock/converse-generation.ts` both import it. Set no denied topics.
- **Bundled allowlists:** Pass `gitlabProjects` and `confluenceSpaces` via `bundledFiles` (`allowlistJson(...)`) as `allowed-projects.json` / `allowed-spaces.json`, never in Lambda `environment` (4 KB cap).
- **Ingestion Lambda bundling:** Create every ingestion Lambda through `ingestionFunction` (`constructs/ingestion-function.ts`: Node 24, `externalModules: []`, `keepNames: true`, handler `index.handler`); match templates by construct ID or env, not handler.
- **Sync lock & duration:** Keep all sync timeouts and fixed ownership durations (`IMPORT_LOCK`, `INDEX_LOCK`, never renewed, ADR-0022) in `constructs/sync-timing.ts`. Keep `ImportDurationAlarm` between worker stop time (timeout minus `TIME_MARGIN_MS`) and importer timeout.
- **Query API:** Raise `STAGE_THROTTLE_RATE`/`STAGE_THROTTLE_BURST` alongside `QUERY_RESERVED_CONCURRENCY`; keep the `THROTTLED` gateway response body kind (`request/rate-limited`) in `GATEWAY_ERROR_KINDS`; create CORS `OPTIONS` only when `allowedOrigins` is set (allowing `x-ask-hiba-session-id`); keep `cloudWatchRole: false`.
- **Production review hash:** `scripts/deploy-production.ts` synthesises once into `cdk.out`, hashes it, and passes `--app cdk.out` to `diff` and `deploy`; `deploy:review` refuses non-`ENHANCED` production vector index mode.
