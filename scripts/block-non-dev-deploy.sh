#!/usr/bin/env bash
# PreToolUse hook for Bash (wired in the local, untracked .claude/settings.json).
# Blocks a typed command that deploys by any route except ./scripts/deploy-dev.sh, and commands
# that set up a production run (GITLAB_CI=..., env=prod). Exit 2 blocks the call and shows stderr
# to the agent; exit 0 allows it.
# The hook sees only the typed command, not what a package script expands to. It is a convenience:
# production protection stays in CI and IAM (the builder and deployer credentials cannot deploy
# production). Reads the tool-call JSON on stdin.
set -u

command="$(python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("tool_input", {}).get("command", ""))
except Exception:
    pass' 2>/dev/null)"

[[ -z "$command" ]] && exit 0

# cdk deploy | run deploy (not run deploy:validate) | deploy:production | deploy-production.ts deploy
# | GITLAB_CI= | env=prod
pattern='(cdk[[:space:]]+deploy|run[[:space:]]+deploy([[:space:];&|]|$)|deploy:production|deploy-production\.ts[[:space:]]+deploy|GITLAB_CI=|env=prod)'

if [[ "$command" =~ $pattern ]]; then
  {
    echo "BLOCKED: only ./scripts/deploy-dev.sh [--deploy] may deploy from this checkout (dev account)."
    echo "Production deploys run in CI only. Use ./scripts/deploy-dev.sh for dev."
  } >&2
  exit 2
fi
exit 0
