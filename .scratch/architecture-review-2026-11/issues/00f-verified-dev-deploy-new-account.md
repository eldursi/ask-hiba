# 00f — Deployer: configure and deploy dev in the new account

Status: ready-for-human
Blocked by: 14, 21, 39
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
This is the deployer's only ticket. It starts after every build ticket is done on the builder machine and pushed. On the new machine, a coding agent with limited scope follows `docs/deploy-dev-from-a-laptop.md` from a fresh clone to a dev deploy in the new AWS account. It changes configuration only (the files the guide lists as deployer-editable) and never application or infrastructure code; if a code change looks necessary, it stops and reports. Every place where the agent had to guess, ask, or read code becomes a fix on the builder machine.

## Done when
- [ ] Fresh clone of the pushed branch shows the spec, all tickets and the plan (`ls .scratch/architecture-review-2026-11/issues | wc -l` matches the builder machine).
- [ ] Fresh clone → toolchain check PASS → pre-deploy checks (`--checks`) PASS → deploy → quick check result as documented, each recorded with date and output in the decision log.
- [ ] Before the deploy: no Spend stop or Content pause item is set and no sync runs (D-221, D-222, D-224). An old `state.json` or lock item that stops a run is deleted once (D-224, D-225).
- [ ] After the deploy: the `SyncNoRedrive` managed policy is new (its description changed, D-231); attach it again to every Owner and Deployer role (`DEPLOYER.md`, "Redrive is denied").
- [ ] After the deploy and the activation delay, the `project` cost tag shows Active (activated in the management account if the account is in an Organization).
- [ ] A list of every point where the agent had to guess (empty, or each item turned into a fix or a ticket).
- [ ] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded.

## Test seam
Manual, with the agent.

## Notes
Blocks nothing in the plan; it proves the repo is agent ready. Production go-live (34) stays separate.

## Comments
- Removed the refusal-card screenshot item: the deck no longer has that slide, and `ui-dev-refusal.png` is deleted. The refusal now appears in the deck as text (slides 39 and 58).
