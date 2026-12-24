#!/usr/bin/env bash
# try-it.sh: try the deployed ask-hiba in the dev AWS account, step by step.
# Dev account only: do not point it at production.
# Usage: AWS_PROFILE=<dev profile> EXPECTED_ACCOUNT_ID=<dev account id> ./scripts/try-it.sh [--yes]
# It tries the copy of the current git branch; DEPLOYMENT_NAME=<name> picks another copy, DEPLOYMENT_NAME=none the unsuffixed one.
#   --yes  do not wait for Enter, and skip the optional sync step.
# Stage 2 runs the quick check, which writes 1 feedback item. Stage 6 starts a sync behind a y/N question.
# Plain-words guide: docs/deploy-dev-from-a-laptop.md, "Try it with the wizard".

set -euo pipefail

if [[ -t 1 ]] && command -v tput >/dev/null 2>&1 && [[ "$(tput colors 2>/dev/null || echo 0)" -ge 8 ]]; then
  BOLD=$(tput bold); DIM=$(tput dim); RESET=$(tput sgr0)
  BLUE=$(tput setaf 4); GREEN=$(tput setaf 2); YELLOW=$(tput setaf 3)
else
  BOLD=""; DIM=""; RESET=""; BLUE=""; GREEN=""; YELLOW=""
fi

TOTAL_STAGES=6
_STAGE_INDEX=0

# _clear wipes the terminal so only the current step is on screen. No-op when
# output isn't a terminal, so piped logs stay readable.
_clear() {
  [[ -t 1 ]] || return 0
  if command -v tput >/dev/null 2>&1 && tput clear 2>/dev/null; then return 0; fi
  printf '\033[2J\033[3J\033[H'
}

# stage "Name" clears the screen, then announces a stage and shows progress.
# Clearing keeps only the current step on screen.
stage() {
  _clear
  _STAGE_INDEX=$((_STAGE_INDEX + 1))
  printf '\n%s%s▸ Stage %s/%s · %s%s\n' \
    "$BOLD" "$BLUE" "$_STAGE_INDEX" "$TOTAL_STAGES" "$1" "$RESET"
}

# say "..." prints a plain instruction line.
say()  { printf '  %s\n' "$1"; }
note() { printf '  %s%s%s\n' "$DIM" "$1" "$RESET"; }
warn() { printf '  %s⚠ %s%s\n' "$YELLOW" "$1" "$RESET"; }

EXPECTED_ACCOUNT="${EXPECTED_ACCOUNT_ID:-}"
REGION="eu-west-1"
# The copy of the current git branch (DEPLOYMENT_NAME overrides it, "none" is the unsuffixed copy): scripts/deployment-name.sh.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/deployment-name.sh
source "$ROOT/scripts/deployment-name.sh"
resolve_deployment_suffix "$ROOT" || exit 1
INGESTION_STACK="$(stack_name AskHibaIngestionStack)"
RETRIEVAL_STACK="$(stack_name AskHibaRetrievalStack)"
AUDIT_LOG_GROUP="/ask-hiba/audit-retrieval${DEPLOYMENT_SUFFIX:+-$DEPLOYMENT_SUFFIX}"
DAILY_CAP="?" # read from the query Lambda in stage 1
OUT_OF_CORPUS_QUESTION="What is the capital of France?"

WORK_DIR="$(mktemp -d)"
RUN_ID="tryit-$(date -u +%Y%m%dT%H%M%S)-$RANDOM"
YES=0
QUESTIONS=0
RESULTS=()
API_URL=""

# pause "msg" waits for Enter. confirm "question" is a y/N gate that succeeds on yes.
# --yes: no waiting, and every y/N question answers No (the optional steps write to AWS).
pause() { if (( YES )); then return 0; fi; printf '  %s%s%s ' "$DIM" "${1:-Press Enter to continue}" "$RESET"; read -r _ || true; }
confirm() {
  if (( YES )); then printf '  %s? %s [y/N] N (--yes)%s\n' "$YELLOW" "$1" "$RESET"; return 1; fi
  local reply=""
  printf '  %s? %s [y/N] ' "$YELLOW" "$1"
  read -r reply || true
  [[ "$reply" =~ ^[Yy] ]]
}

record() { RESULTS+=("$1|$2|$3"); }
pass() { printf '  %sPASS%s %s\n' "$GREEN$BOLD" "$RESET" "$2"; record "$1" PASS "$2"; }
fail() { printf '  %sFAIL%s %s\n' "$YELLOW$BOLD" "$RESET" "$2"; record "$1" FAIL "$2"; }
skip() { printf '  %sSKIP%s %s\n' "$DIM$BOLD" "$RESET" "$2"; record "$1" SKIP "$2"; }

trap 'rm -rf "$WORK_DIR"' EXIT

# post_query TEXT NAME: POST /query, body to $WORK_DIR/NAME.json, status to HTTP. Counts 1 question.
post_query() {
  local payload
  payload="$(python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1]}))' "$1")"
  QUESTIONS=$((QUESTIONS + 1))
  HTTP="$(curl -sS -o "$WORK_DIR/$2.json" -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
    --max-time 60 -d "$payload" "${API_URL}query" 2>"$WORK_DIR/$2.err" || true)"
  [[ -n "$HTTP" ]] || HTTP="000"
}

# cost_count: today's question counter in the FreshnessTable (0 when no question was asked today).
cost_count() {
  aws dynamodb get-item --region "$REGION" --table-name "$FRESHNESS_TABLE" --consistent-read \
    --key "{\"pk\":{\"S\":\"count#$(date -u +%F)\"}}" --output json 2>/dev/null \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("Item",{}).get("count",{}).get("N","0"))' \
    2>/dev/null || echo -1
}

# stack_resource STACK TYPE NAME-PART: physical id of the stack resource whose logical id contains NAME-PART.
stack_resource() {
  aws cloudformation describe-stack-resources --region "$REGION" --stack-name "$1" \
    --query "StackResources[?ResourceType=='$2' && contains(LogicalResourceId,'$3')].PhysicalResourceId | [0]" --output text
}

summary() {
  _clear
  printf '\n%s%s  Summary%s\n\n' "$BOLD" "$BLUE" "$RESET"
  printf '  %-5s %-28s %-6s %s\n' "Stage" "Check" "Result" "Reason"
  printf '  %-5s %-28s %-6s %s\n' "-----" "----------------------------" "------" "------"
  local row n=0 name verdict reason
  if (( ${#RESULTS[@]} )); then
    for row in "${RESULTS[@]}"; do
      name="${row%%|*}"; row="${row#*|}"; verdict="${row%%|*}"; reason="${row#*|}"
      n=$((n + 1))
      printf '  %-5s %-28s %-6s %s\n' "$n" "$name" "$verdict" "$reason"
    done
  fi
  printf '\n  questions spent: %s\n' "$QUESTIONS"
  note "(every /query call counts; the daily cap is $DAILY_CAP questions for the whole organisation)"
  printf '\n'
}

run_wizard() {

for arg in "$@"; do
  case "$arg" in
    --yes|-y) YES=1 ;;
    -h|--help) printf 'Usage: AWS_PROFILE=<dev profile> EXPECTED_ACCOUNT_ID=<dev account id> ./scripts/try-it.sh [--yes]\n  --yes  no waiting, optional steps skipped\n'; exit 0 ;;
    *) printf 'unknown option: %s (use --yes or --help)\n' "$arg"; exit 2 ;;
  esac
done
for tool in aws curl python3 pnpm; do
  command -v "$tool" >/dev/null 2>&1 || { printf 'missing tool: %s. Install it, then run this again.\n' "$tool"; exit 1; }
done
if [[ ! "$EXPECTED_ACCOUNT" =~ ^[0-9]{12}$ ]]; then
  printf 'Set EXPECTED_ACCOUNT_ID to the 12-digit dev account id, then run this again.\n'; exit 2
fi

_clear
printf '\n%s%s  Try the ask-hiba in dev%s\n' "$BOLD" "$BLUE" "$RESET"
printf '%s  %s stages. Each stage says what it does, runs it and says PASS or FAIL.%s\n' "$DIM" "$TOTAL_STAGES" "$RESET"
note "Stages 1-5 only read, except that each question uses 1 of the daily questions and the quick check writes 1 feedback item."
note "Stage 6 starts a sync in dev, so it asks first. Stop at any time with Ctrl-C."
printf '\n'
pause "Press Enter to start."

# ── 1 ───────────────────────────────────────────────────────────────────────
stage "Who am I, and where is the API?"
say "This step checks that you are signed in to the dev account and finds the API address."
ACCOUNT="$(aws sts get-caller-identity --region "$REGION" --query Account --output text 2>"$WORK_DIR/sts.err" || true)"
if [[ "$ACCOUNT" != "$EXPECTED_ACCOUNT" ]]; then
  fail "Identity and API URL" "signed in to '${ACCOUNT:-nothing}', not $EXPECTED_ACCOUNT"
  note "$(head -c 300 "$WORK_DIR/sts.err")"
  say "Sign in to the dev account first, for example: AWS_PROFILE=<dev profile> ./scripts/try-it.sh"
  say "Stopping now: the other steps must not run against the wrong account."
  exit 1
fi
say "account:  $ACCOUNT"
API_URL="$(aws cloudformation describe-stacks --region "$REGION" --stack-name "$RETRIEVAL_STACK" \
  --query "Stacks[0].Outputs[?starts_with(OutputKey,'QueryApiEndpoint')].OutputValue | [0]" --output text 2>/dev/null || true)"
FRESHNESS_TABLE="$(stack_resource "$INGESTION_STACK" AWS::DynamoDB::Table FreshnessTable 2>/dev/null || true)"
QUERY_FN="$(stack_resource "$RETRIEVAL_STACK" AWS::Lambda::Function QueryApiQueryFn 2>/dev/null || true)"
DAILY_CAP="$(aws lambda get-function-configuration --region "$REGION" --function-name "$QUERY_FN" \
  --query 'Environment.Variables.DAILY_CAP' --output text 2>/dev/null || echo '?')"
if [[ "$API_URL" != https://* ]]; then
  fail "Identity and API URL" "no QueryApiEndpoint output on $RETRIEVAL_STACK"
  exit 1
fi
[[ "$API_URL" == */ ]] || API_URL="$API_URL/"
say "API URL:  $API_URL"
say "questions used today, before this run: $(cost_count) of $DAILY_CAP"
pass "Identity and API URL" "account $ACCOUNT, API URL found"
pause

# ── 2 ───────────────────────────────────────────────────────────────────────
stage "Quick check of the API"
say "This step runs pnpm run quick-check: a grounded question, a question the docs cannot answer,"
say "an empty request and 1 thumbs-up feedback. Its own lines follow."
QC_RC=0
(cd "$ROOT" && ASK_HIBA_BASE_URL="$API_URL" pnpm run quick-check) > "$WORK_DIR/quick-check.out" 2>&1 || QC_RC=$?
QUESTIONS=$((QUESTIONS + 2))
sed 's/^/  /' "$WORK_DIR/quick-check.out"
if (( QC_RC == 0 )); then pass "Quick check" "quick-check exited 0"
else fail "Quick check" "quick-check exited $QC_RC (see the lines above)"; fi
pause

# ── 3 ───────────────────────────────────────────────────────────────────────
stage "Same question twice"
say "This step sends 1 question twice and reads the daily counter after each call."
note "The response does not show the counter, so the step reads it from the FreshnessTable ($FRESHNESS_TABLE)."
C0="$(cost_count)"
post_query "$OUT_OF_CORPUS_QUESTION" q4a; H1="$HTTP"
C1="$(cost_count)"
post_query "$OUT_OF_CORPUS_QUESTION" q4b; H2="$HTTP"
C2="$(cost_count)"
say "counter before: $C0, after call 1 (HTTP $H1): $C1, after call 2 (HTTP $H2): $C2"
say "call 1 spent $((C1 - C0)) question(s); call 2 spent $((C2 - C1)) question(s)."
if (( C0 < 0 || C1 < 0 || C2 < 0 )); then
  fail "Same question twice" "could not read the counter in $FRESHNESS_TABLE"
elif [[ "$H1" != 200 || "$H2" != 200 ]]; then
  fail "Same question twice" "HTTP $H1 and $H2, expected 200 and 200"
elif (( C1 - C0 >= 1 && C2 - C1 >= 1 )); then
  say "The API does not de-duplicate: nothing replays a call, so each call spends 1 question."
  pass "Same question twice" "counter +$((C1 - C0)) then +$((C2 - C1)): each call counts"
else
  fail "Same question twice" "the counter did not move ($C0 -> $C1 -> $C2): the cost guard did not count"
fi
pause

# ── 4 ───────────────────────────────────────────────────────────────────────
stage "Audit records for stage 3"
say "This step reads the audit log (the record kept of every question) for the 2 questions of stage 3."
trace_of() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("traceId") or "")' "$WORK_DIR/$1.json" 2>/dev/null || true; }
TRACE_A="$(trace_of q4a)"; TRACE_B="$(trace_of q4b)"
FOUND=0
for _try in 1 2 3 4 5 6; do
  aws logs filter-log-events --region "$REGION" --log-group-name "$AUDIT_LOG_GROUP" \
    --start-time $(( $(date +%s) * 1000 - 600000 )) --output json > "$WORK_DIR/audit.json" 2>"$WORK_DIR/audit.err" || true
  FOUND="$(python3 -c '
import json, sys
try:
    events = json.load(open(sys.argv[1])).get("events", [])
except Exception:
    events = []
keys = sys.argv[2:]  # traceIds
found = 0
for key in keys:
    for e in events:
        try:
            r = json.loads(e["message"])
        except Exception:
            continue
        if r.get("traceId") == key:
            found += 1
            break
print(found)
' "$WORK_DIR/audit.json" "$TRACE_A" "$TRACE_B")"
  [[ "$FOUND" == 2 ]] && break
  note "found $FOUND of 2 records; the log can lag a few seconds, so waiting 5 s..."
  sleep 5
done
python3 -c '
import json, sys
try:
    events = json.load(open(sys.argv[1])).get("events", [])
except Exception:
    events = []
for key in sys.argv[2:]:
    rec = None
    for e in events:
        try:
            r = json.loads(e["message"])
        except Exception:
            continue
        if r.get("traceId") == key:
            rec = r
    if rec is None:
        print("  traceId %s: no record found" % key); continue
    rt = rec.get("retrievedSources") or []
    scores = [x.get("score") for x in rt if isinstance(x.get("score"), (int, float))]
    print("  traceId:        %s" % rec.get("traceId"))
    print("  outcome:        %s (refused=%s)" % (rec.get("outcome"), str(rec.get("outcome") == "refused").lower()))
    print("  citedUris:      %s" % (", ".join(rec.get("citedUris") or []) or "none"))
    print("  retrievedSources: %d passage(s), %d cited%s" % (len(rt), sum(1 for x in rt if x.get("cited")), (", top score %.3f" % max(scores)) if scores else ""))
    print("")
' "$WORK_DIR/audit.json" "$TRACE_A" "$TRACE_B"
if [[ "$FOUND" == 2 ]]; then pass "Audit records" "2 of 2 records found in $AUDIT_LOG_GROUP"
else fail "Audit records" "$FOUND of 2 records found in $AUDIT_LOG_GROUP after 30 s"; fi
pause

# ── 5 ───────────────────────────────────────────────────────────────────────
stage "Alarms and their states"
say "This step lists every ask-hiba alarm and whether it is OK or firing (ALARM)."
if aws cloudwatch describe-alarms --region "$REGION" --alarm-name-prefix AskHiba --output json > "$WORK_DIR/alarms.json" 2>"$WORK_DIR/alarms.err"; then
  ALARM_LINE="$(python3 -c '
import json, re, sys
d = json.load(open(sys.argv[1]))
rows = [(a["AlarmName"], a["StateValue"]) for a in d.get("MetricAlarms", []) + d.get("CompositeAlarms", [])]
w = max([len(re.sub(r"-[A-Za-z0-9]{8,}$", "", n)) for n, _ in rows] + [10])
print("  %-*s  %s" % (w, "Alarm", "State"), file=sys.stderr)
print("  %s  %s" % ("-" * w, "-----"), file=sys.stderr)
for n, s in sorted(rows):
    print("  %-*s  %s" % (w, re.sub(r"-[A-Za-z0-9]{8,}$", "", n), s), file=sys.stderr)
firing = sum(1 for _, s in rows if s == "ALARM")
print("%d|%d" % (len(rows), firing))
' "$WORK_DIR/alarms.json" 2>&1 >"$WORK_DIR/alarms.count")"
  printf '%s\n' "$ALARM_LINE"
  IFS='|' read -r N_ALARMS N_FIRING < "$WORK_DIR/alarms.count"
  if (( N_ALARMS > 0 )); then
    pass "Alarms listed" "$N_ALARMS alarms, $N_FIRING in ALARM (see docs/RUNBOOK.md for each)"
  else
    fail "Alarms listed" "no alarm starts with AskHiba in $REGION"
  fi
else
  fail "Alarms listed" "describe-alarms failed: $(head -c 200 "$WORK_DIR/alarms.err")"
fi
pause

# ── 6 ───────────────────────────────────────────────────────────────────────
stage "Optional: run 1 sync"
say "This step starts the sync (the job that copies the docs into the index) and follows it for 3 minutes."
say "It starts ImportSource for GitLab. A finished import sends an index request to SQS, which starts IndexSource to index that source."
SYNC_ARN="$(stack_resource "$INGESTION_STACK" AWS::StepFunctions::StateMachine ImportSourceMachine 2>/dev/null || true)"
note "state machine: $SYNC_ARN"
if ! confirm "Start 1 sync in dev now?"; then
  skip "Sync run" "not chosen"
else
  EXEC_ARN="$(aws stepfunctions start-execution --region "$REGION" --state-machine-arn "$SYNC_ARN" \
    --name "$RUN_ID" --input '{"source":"gitlab"}' --query executionArn --output text 2>"$WORK_DIR/sfn.err" || true)"
  if [[ "$EXEC_ARN" != arn:* ]]; then
    fail "Sync run" "could not start: $(head -c 200 "$WORK_DIR/sfn.err")"
  else
    STATUS=RUNNING
    for _i in $(seq 1 18); do
      STATUS="$(aws stepfunctions describe-execution --region "$REGION" --execution-arn "$EXEC_ARN" --query status --output text)"
      say "status after $((_i * 10)) s: $STATUS"
      [[ "$STATUS" == RUNNING ]] || break
      sleep 10
    done
    aws stepfunctions get-execution-history --region "$REGION" --execution-arn "$EXEC_ARN" --output json > "$WORK_DIR/sfn.json"
    python3 -c '
import json, sys
ev = json.load(open(sys.argv[1]))["events"]
path = [e["stateEnteredEventDetails"]["name"] for e in ev if "stateEnteredEventDetails" in e]
print("  state path: " + " -> ".join(path))
for e in ev:
    if e["type"] == "ExecutionFailed":
        d = e.get("executionFailedEventDetails", {})
        print("  failure:    %s %s" % (d.get("error", ""), d.get("cause", "")[:200]))
' "$WORK_DIR/sfn.json"
    case "$STATUS" in
      SUCCEEDED) pass "Sync run" "ImportSource SUCCEEDED; IndexSource run gitlab-$RUN_ID indexes next (Step Functions console)" ;;
      RUNNING) fail "Sync run" "still RUNNING after 3 minutes; check it in the Step Functions console" ;;
      *) fail "Sync run" "$STATUS (see the state path and the failure above)" ;;
    esac
  fi
fi
pause "Press Enter for the summary."

summary
}

run_wizard "$@"; exit
