# ingestion/ - source import rules

Follow root `AGENTS.md`. For folder overview, front-matter contract, allowlists, adding a source and live tests, read `README.md`; for all `INGESTION_ENV` variables, read `../docs/deploy/configuration-reference.md`; for sync design, see ADR-0022 and ADR-0026.

## Rules

1. **State file is the sole per-document memory.** Every state write uses conditional `If-Match` on the previous ETag and `stableJson`. A refused write or lost answer ends with `ScopeOwned`; only `AccessDenied` and `NoSuchBucket` (`refusedBeforeApply`, `core/errors.ts`) propagate under their own name.
2. **Conditional corpus writes in fixed order.** Every corpus write and delete is conditional; an unadoptable refusal throws `CorpusWriteRefused`. Mark a batch `inFlight` in the state file before its first corpus write. Per document: removals delete body first; deprecated new versions write metadata first; all other writes write body first.
3. **Never drop records on a partial listing.** Only a complete inventory removes unlisted records. After a delta (GitLab compare), remove only on explicit deletion (removals still execute even if the rest of the scope is incomplete). Send S3 deletes only for keys with a `docs` or `refetch` entry; complete inventories clear `failures` for keys not planned for a read.
4. **Holding back and versioning.** Bodies have no size cap. Hold back non-UTF-8 bodies, malformed/oversize metadata, and documents failing 3 runs (`unread-3-runs`, retried on every import). Any held-back new version marks the stored old version `deprecated: true`. GitLab requires a commit date (unavailable leaves the file unread); Confluence preserves the listing's deprecated flag. Never invent a version identity: use blob id, `commit:<head sha>` or Confluence token.
5. **Layering and no document text in logs.** Only `aws/` and `handlers/` touch the AWS SDK or env; `core/` imports no AWS SDK and no `sources/`; no source imports another source. Never log or throw document text (paths, ids and counts only).

## Tests

- Run `pnpm exec vitest run ingestion` (coverage: `pnpm run test:coverage:ingestion`, 90 % target, unenforced).
- Place unit tests next to code as `<file>.test.ts` (or `<file>.<topic>.test.ts`). Put shared doubles in `tests/support/` and opt-in dev live suites in `tests/live/`. A test module never imports another test module. Layering/env rules inspect production files only.

## Gotchas

- **Thrown error names reach Step Functions:** Unlike `src/`, ingestion throws explicit named errors (`LockLost`, `ScopeOwned`, `CorpusWriteRefused`, `StateCorruptError`, `ImportRequestInvalid`, `AccessDenied`/`NoSuchBucket`) so Step Functions catches them, drains and emails the name (`../tests/import-error-routes.test.ts`). Importers never start KB ingestion jobs (`IndexSource` does via SQS).
- **AWS client timeouts:** Every client in `aws/clients.ts` must use `CLIENT_CONFIG` (`eu-west-1`, connection + request timeout with `throwOnRequestTimeout: true`; without it the SDK only logs a warning).
- **Retry-After cap:** `retry` carries at most `MAX_REQUESTED_WAIT_SECONDS` (3,600 s) and never shortens waits; longer waits fail the scope immediately (`ListingUnavailable` or `DocumentReadFailed` + log-only `RAG_INGEST_WAIT_TOO_LONG`).
- **State file schema & allowlists:** State files live under `ingestion-state/<source>/` (outside indexed prefixes) with no schema version — the strict parser rejects unknown shapes. Allowlist changes require a redeploy (`allowed-projects.json` / `allowed-spaces.json`).
- **Lock recovery:** `acquireImport` re-reads after a refused put to adopt its own applied retry, and recovers another execution's lock only after confirming that execution ended. `finalise-index.ts` commits and releases in 1 transaction.
