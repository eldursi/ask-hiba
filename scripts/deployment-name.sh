# Sourced by deploy-dev.sh and try-it.sh (not run by itself). Each git branch deploys its own copy of HIBA in
# the dev account; its stack names carry a short suffix made from the branch name (infra/deployment-name.ts).
#
# resolve_deployment_suffix ROOT sets DEPLOYMENT_SUFFIX (empty for the unsuffixed names), and
# stack_name BASE prints the stack name of this copy.
#   DEPLOYMENT_NAME=<name>   use this name instead of the git branch
#   DEPLOYMENT_NAME=none     the copy without a suffix (the names a dev deploy had before branch copies)
DEPLOYMENT_SUFFIX=""

resolve_deployment_suffix() {
  local root="$1" raw="${DEPLOYMENT_NAME:-}"
  if [[ -z "$raw" ]]; then
    raw="$(git -C "$root" rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
    if [[ -z "$raw" || "$raw" == HEAD ]]; then
      echo "ERROR: no git branch to name this copy after (detached HEAD?). Set DEPLOYMENT_NAME=<name>, or DEPLOYMENT_NAME=none for the unsuffixed copy." >&2
      return 1
    fi
  fi
  if [[ "$raw" == none ]]; then DEPLOYMENT_SUFFIX=""; return 0; fi
  DEPLOYMENT_SUFFIX="$(cd "$root" && pnpm exec tsx infra/deployment-name.ts "$raw")" || return 1
}

stack_name() { printf '%s%s' "$1" "${DEPLOYMENT_SUFFIX:+-$DEPLOYMENT_SUFFIX}"; }
