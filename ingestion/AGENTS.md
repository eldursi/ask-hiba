# ingestion/ - source import rules

Front-matter contract, allowlists, adding a source and live tests → `README.md`. All `INGESTION_ENV` variables → `../docs/deploy/configuration-reference.md`. Sync design → ADR-0022, ADR-0026.

## Rules

1. **State file is sole per-document memory.** Write every state update with conditional `If-Match` on the previous ETag using `stableJson`. Treat a refused write or lost answer as `ScopeOwned`; propagate only `AccessDenied` and `NoSuchBucket` (`refusedBeforeApply`, `core/errors.ts`) under their own name.
2. **Conditional corpus writes in fixed order.** Issue conditional corpus writes/deletes (`CorpusWriteRefused` on unadoptable refusal). Mark a batch `inFlight` in the state file before its first corpus write. Per document: delete body first on removal; write metadata first for deprecated new versions; write body first otherwise.
3. **Complete listing required to drop unlisted records.** Drop unlisted records only after a complete inventory; on a GitLab delta, delete only explicitly removed keys (running removals even if the rest of the scope is incomplete). Issue S3 deletes only for keys in `docs` or `refetch`; clear `failures` on complete inventory for keys not planned for read.
4. **Hold-back and versioning.** Accept arbitrary body sizes. Hold back non-UTF-8 bodies, malformed/oversize metadata, and documents failing 3 runs (`unread-3-runs`, retried every import). Mark the stored old version `deprecated: true` whenever a new version is held back. Require a commit date for GitLab (leave unread if absent); keep the listing's deprecated flag for Confluence. Derive version identity solely from blob id, `commit:<head sha>` or Confluence token.
5. **Source isolation & safe logs.** Keep `aws/` and `handlers/` as the only folders touching AWS SDKs or env, keep `core/` independent of `sources/`, and keep each source independent of other sources. Log and throw paths, ids and counts only — never document text.

## Tests

- Co-locate unit tests as `<file>.test.ts` (or `<file>.<topic>.test.ts`), keep shared doubles in `tests/support/`, and put opt-in dev live suites in `tests/live/`. Keep test modules independent (never import another test module). Run `pnpm run test:coverage:ingestion` for the coverage report (90 % line/branch is a target, with no enforced threshold).

## Gotchas

- **Named errors drive Step Functions:** Throw explicit named error classes (`LockLost`, `ScopeOwned`, `CorpusWriteRefused`, `StateCorruptError`, `ImportRequestInvalid`, `AccessDenied`/`NoSuchBucket`) so Step Functions drains, releases and emails the error name (`../tests/import-error-routes.test.ts`). Importers enqueue index requests via SQS and never start KB ingestion jobs directly.
- **Client timeouts:** Build every AWS client in `aws/clients.ts` via `CLIENT_CONFIG` (`throwOnRequestTimeout: true`; without it, the SDK only logs a warning).
- **Retry-After cap:** Pass through waits up to `MAX_REQUESTED_WAIT_SECONDS` (3,600 s) without shortening; fail longer waits immediately (`ListingUnavailable` or `DocumentReadFailed` + log-only `ASK_HIBA_INGEST_WAIT_TOO_LONG`).
- **Strict state schema & bundled allowlists:** State files under `ingestion-state/<source>/` carry no schema version (strict parser rejects unknown shapes); allowlist changes (`allowed-projects.json`, `allowed-spaces.json`) require a redeploy.
- **Lock recovery:** `acquireImport` re-reads after a refused put to adopt its own applied retry and recovers another execution's lock only after confirming that execution ended. `finalise-index.ts` commits and releases in 1 transaction.
