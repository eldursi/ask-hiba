#!/usr/bin/env bash
# Toolchain check: one PASS or FAIL line per tool, the exact fix under each FAIL, exit 1 on any FAIL.
# Read-only. It needs no AWS access and changes nothing on the machine.
# Pins come from the repo: .nvmrc, package.json "packageManager", .python-version, requirements-docs.txt, requirements-cfn.txt.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0
pass() { printf 'PASS %s\n' "$1"; }
fail() { printf 'FAIL %s\n     fix: %s\n' "$1" "$2"; failed=1; }
have() { command -v "$1" >/dev/null 2>&1; }

# node: the major in .nvmrc is the minimum (package.json engines says ">=24").
want_node=$(tr -d 'v \n' < .nvmrc | cut -d. -f1)
if have node; then
  got_node=$(node -p 'process.versions.node')
  if [ "${got_node%%.*}" -gt "$want_node" ]; then pass "node v$got_node (newer than the $want_node in .nvmrc; CI and the Lambdas run $want_node)"
  elif [ "${got_node%%.*}" -eq "$want_node" ]; then pass "node v$got_node (.nvmrc pins $want_node)"
  else fail "node v$got_node is older than $want_node (.nvmrc)" "nvm install $want_node && nvm use $want_node"; fi
else fail "node not found" "nvm install $want_node && nvm use $want_node"; fi

# pnpm: the installed version must equal the "packageManager" pin. Checked from a neutral directory,
# because inside the repo pnpm switches itself to the pinned version and would always match.
want_pnpm=$(sed -n 's/.*"packageManager": *"pnpm@\([^"+]*\)[^"]*".*/\1/p' package.json)
install_pnpm="curl -fsSL https://get.pnpm.io/install.sh | env PNPM_VERSION=$want_pnpm sh -"
if have pnpm; then
  got_pnpm=$(cd "${TMPDIR:-/tmp}" && pnpm --version 2>/dev/null)
  if [ "$got_pnpm" = "$want_pnpm" ]; then pass "pnpm $got_pnpm (packageManager pins $want_pnpm)"
  else fail "pnpm ${got_pnpm:-unknown} is not $want_pnpm (packageManager)" "$install_pnpm"; fi
else fail "pnpm not found" "$install_pnpm"; fi

# python: only the docs builder needs it, and zensical needs Python 3.11 or newer (its Requires-Python).
# .python-version is the exact version pyenv and the CI image use; any 3.11 or newer passes here.
min_py=3.11
want_py=$(tr -d ' \n' < .python-version)
if have python3 && python3 -c "import sys; sys.exit(0 if sys.version_info[:2] >= tuple(map(int, '$min_py'.split('.'))) else 1)" 2>/dev/null; then
  pass "python $(python3 -c 'import platform; print(platform.python_version())') (the docs builder needs $min_py or newer; .python-version pins $want_py)"
else fail "python $min_py or newer not found" "pyenv install $want_py && pyenv local $want_py"; fi

# docs packages: every name==version line in requirements-docs.txt must be installed at that version.
missing=""
while IFS= read -r line; do
  case "$line" in ''|\#*) continue ;; esac
  name=${line%%==*}
  version=${line##*==}
  got=$(python3 -m pip show "$name" 2>/dev/null | sed -n 's/^Version: //p')
  [ "$got" = "$version" ] || missing="$missing $name==$version"
done < requirements-docs.txt
if [ -z "$missing" ]; then pass "docs packages (requirements-docs.txt)"
else fail "docs packages missing or wrong version:$missing" "python3 -m pip install -r requirements-docs.txt"; fi

# cfn-lint packages: every name==version line in requirements-cfn.txt must be installed at that version.
missing_cfn=""
while IFS= read -r line; do
  case "$line" in ''|\#*) continue ;; esac
  name=${line%%==*}
  version=${line##*==}
  got=$(python3 -m pip show "$name" 2>/dev/null | sed -n 's/^Version: //p')
  [ "$got" = "$version" ] || missing_cfn="$missing_cfn $name==$version"
done < requirements-cfn.txt
if [ -z "$missing_cfn" ]; then pass "cfn-lint packages (requirements-cfn.txt)"
else fail "cfn-lint packages missing or wrong version:$missing_cfn" "python3 -m pip install -r requirements-cfn.txt"; fi

# aws: a CLI new enough to have the s3vectors and bedrock commands (help pages are offline).
if have aws && aws s3vectors help </dev/null >/dev/null 2>&1 && aws bedrock help </dev/null >/dev/null 2>&1; then
  pass "aws $(aws --version 2>&1 | cut -d' ' -f1)"
else fail "aws CLI v2 with s3vectors and bedrock commands not found" "brew install awscli || brew upgrade awscli"; fi

# cdk: the CLI comes from devDependencies, so it needs pnpm and an install.
# Run the installed binary, not `pnpm exec`: pnpm exec can install packages, and this check changes nothing.
if [ -x node_modules/.bin/cdk ] && cdk_version=$(node_modules/.bin/cdk --version 2>/dev/null) && [ -n "$cdk_version" ]; then pass "cdk $cdk_version"
else fail "cdk CLI not runnable (needs pnpm and installed dependencies)" "pnpm install --frozen-lockfile"; fi

# source control
if have git; then pass "git $(git --version | cut -d' ' -f3)"
else fail "git not found" "xcode-select --install"; fi

exit "$failed"
