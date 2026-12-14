# 34 — Production go-live

Status: ready-for-human
Blocked by: 02, 88, 14
Plan row: go-live
Spec: ../spec.md

## What to build
Owner-run steps: choose where CI runs (the pipeline is GitLab CI; the repo's remote is GitHub, default branch `main`; if CI moves to GitHub Actions, port the jobs and the manual production gate); production account bootstrap and short-lived CI role; Bedrock model access; activate the cost tag; fill and review the production config; approve the CI deploy. GitLab: a top-level group Owner creates a service account (available on every gitlab.com tier), gives it Reporter on the docs groups, and creates a personal access token with scope `read_api`. Confluence: (after ticket 18 moves the client to v2 and the `api.atlassian.com` base URL) a service account with a scoped API token (`read:page:confluence`, `read:space:confluence`) and read access to the approved spaces only, so restricted pages drop out by themselves. Both tokens go into Secrets Manager with the file method. Then: source-owner approvals; one controlled sync; Backstage plugin and proxy (`credentials: require`, POST only, no direct base URL), proven by one question asked through the real Backstage proxy returning a cited answer; post-deploy proof (`s3vectors:GetIndex` shows `indexMode: ENHANCED`; Citations on real sources, honest Refusal, feedback, pause, alerts, tag-attributed cost); set the daily question cap in the production deploy config (`dailyCap`, delivered to the query Lambda as the `DAILY_CAP` environment variable; change it by editing the value and redeploying). Size it from the cost model (for example 100 users × 3 questions = 300 per day); the default of 10 is a dev value.

## Done when
- [ ] Every step has recorded evidence on the board.
- [ ] Citations verified on real GitLab and Confluence documents.
- [ ] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded.

## Test seam
Manual, with `pnpm run quick-check` and the live eval runner.

## Notes
Sources: GitLab service accounts https://docs.gitlab.com/user/profile/service_accounts/ ; Confluence scoped tokens and service accounts https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/ (verify the exact page at go-live). Full checklist: `DEPLOYER.md` and `docs/owner-checklist.md`.

## Comments
