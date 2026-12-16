#!/usr/bin/env bash
# Dev deploy helper for the S3 Vectors engine (RagIngestionStack + RagRetrievalStack).
#
# WHY THIS EXISTS: RagRetrievalStack needs a context value on EVERY deploy or it self-breaks -
#   --context modelArn=<eu. inference-profile ARN>   (omitted -> query Lambda 502s at cold start:
#                                                     "missing required env var: MODEL_ARN")
# The default is intentionally fail-fast, which makes it very easy to drop the flag on a redeploy
# and take the live API down. This script removes that footgun: it reads the model ARN LIVE from
# Bedrock (the dev default profile id is the only typed model value), then diffs+deploys.
# You do not create an application inference profile by hand. CDK copies modelArn (the eu. system
# profile) into a profile tagged project=rag-system in RagRetrievalStack, and the query Lambda calls
# that copy. The tag lets the budget see model spend.
#
# Usage:
#   AWS_PROFILE=<your-sso-profile> ./scripts/deploy-dev.sh [--checks|--deploy [--yes]] [extra cdk context flags...]
# Without --deploy it only runs `cdk diff` (safe default: look before you leap).
# --yes skips the interactive IAM-change confirmation (needed when no terminal is attached, for
# example a coding agent); the diff you must read is the preview run you did before.
# OPS_ALERT_EMAIL: CDK reads the email only from --context opsAlertEmail, so when the variable is set
# and you pass no --context opsAlertEmail=..., the script passes the variable to CDK as that context.
# Without it the diff would delete the ops alert email subscription. When both are given and differ,
# the script stops before any AWS call. It never prints the address.
# --checks runs read-only account checks (identity, region, bootstrap, models, alert email and its
# confirmed subscription) and
# prints a fix per failure; --deploy runs the same checks first and stops on a failure.
# Override auto-detection with env vars if you need to:
#   MODEL_ARN=<arn>         skip the live Bedrock lookup: the eu. system profile ARN. An application
#                           inference profile ARN also works; the stack then uses it as it is and
#                           makes no profile of its own
#   MODEL_PROFILE_ID=<id>   which eu. inference profile to look up (default: the eu. Haiku 4.5 profile)
#   NON_ANSWER_CHECK_MODEL_ARN=<arn>  optional cheaper model for the non-answer check (default: MODEL_ARN)
#   EMBEDDING_MODEL_ARN=<arn>  the Knowledge Base embedding model, a foundation-model ARN in eu-west-1
#                           (default: embeddingModelArn in cdk.json). Changing it replaces the Knowledge Base.
#   REGION=eu-west-1        target region (default eu-west-1; the stack enforces eu-west-1 anyway)
set -euo pipefail

REGION="${REGION:-eu-west-1}"
# DEPLOY_STACKS picks the stacks to deploy, for example 1 stack only:
# DEPLOY_STACKS=RagRetrievalStack ... --exclusively.
STACKS="${DEPLOY_STACKS:-RagIngestionStack RagRetrievalStack}"
# The dev default generation profile: the 1 typed model id, an accepted exception to rule 2.
DEFAULT_MODEL_PROFILE_ID="eu.anthropic.claude-haiku-4-5-20251001-v1:0"
cd "$(dirname "$0")/.."

# Model Region check: resolve every model ARN through GetInferenceProfile and refuse any
# destination region outside the allowed European set (infra/model-region-check.ts). Prints each
# model's destination regions. Arguments: <name>=<arn> pairs. A function so the pre-deploy checks
# can call it on its own.
check_model_region() {
  pnpm exec tsx infra/model-region-check.ts "$@"
}

# Pre-deploy checks: read-only checks of every account-level input a deploy needs.
# One PASS or FAIL line per check, the exact fix under each FAIL, the cost tag is a WARN on a first deploy and a FAIL once our stacks exist,
# exit 1 on any FAIL. Read API calls (sts, cloudformation describe-stacks and describe-stack-resources, bedrock get-*, ce list-* and get-anomaly-monitors, sns list-*), plus
# 1 bedrock-runtime converse probe per model (about 1 output token; CHECKS_SKIP_MODEL_PROBE=1 skips it).
# Inputs: expectedAccountId and opsAlertEmail come from `--context key=value` on the command line or
# from EXPECTED_ACCOUNT_ID / OPS_ALERT_EMAIL (also anomalyMonitorArn / ANOMALY_MONITOR_ARN). Models: MODEL_ARN or MODEL_PROFILE_ID, plus
# NON_ANSWER_CHECK_MODEL_ARN when set.
pf_failed=0
pf_pass() { printf 'PASS %s\n' "$1"; }
pf_warn() { printf 'WARN %s\n     note: %s\n' "$1" "$2"; }
pf_fail() { printf 'FAIL %s\n     fix: %s\n' "$1" "$2"; pf_failed=$((pf_failed + 1)); }

# Value of `--context key=value` (or `-c key=value`) in the arguments, else the env fallback.
pf_context() {
  local key="$1" fallback="$2"
  shift 2
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --context|-c) if [[ "${2:-}" == "$key="* ]]; then printf '%s' "${2#"$key"=}"; return; fi; shift ;;
      "--context=$key="*) printf '%s' "${1#"--context=$key="}"; return ;;
    esac
    shift
  done
  printf '%s' "$fallback"
}

# Read one dotted path from JSON on stdin; prints nothing when it is absent.
pf_json() {
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{let v=JSON.parse(s);for(const k of process.argv[1].split("."))v=v?.[k];if(v!=null)console.log(typeof v==="object"?JSON.stringify(v):v)}catch{}})' "$1"
}

pre_deploy_checks() {
  pf_failed=0
  local expected_account email account out

  expected_account="$(pf_context expectedAccountId "${EXPECTED_ACCOUNT_ID:-}" "$@")"
  email="$(pf_context opsAlertEmail "${OPS_ALERT_EMAIL:-}" "$@")"

  # 1) Identity. Without credentials nothing else can run, so stop here.
  if ! out="$(aws sts get-caller-identity --region "$REGION" --output json 2>/dev/null)" || [[ -z "$(pf_json Account <<<"$out")" ]]; then
    pf_fail "AWS credentials not resolvable" 'eval "$(aws configure export-credentials --profile <your-profile> --format env)", or run with AWS_PROFILE=<your-profile>'
    printf 'pre-deploy checks: %d failed\n' "$pf_failed"
    return 1
  fi
  account="$(pf_json Account <<<"$out")"
  if [[ -z "$expected_account" ]]; then
    pf_fail "expectedAccountId is not set (signed in to $account)" "pass --context expectedAccountId=<12-digit account id> or export EXPECTED_ACCOUNT_ID"
  elif [[ "$account" == "$expected_account" ]]; then
    pf_pass "account $account matches expectedAccountId"
  else
    pf_fail "account $account is not expectedAccountId $expected_account" "sign in to account $expected_account (AWS_PROFILE=<profile for $expected_account>), or correct expectedAccountId"
  fi

  # 2) Region.
  if [[ "$REGION" == "eu-west-1" ]]; then pf_pass "region $REGION"
  else pf_fail "region $REGION is not eu-west-1" "unset REGION or set REGION=eu-west-1 (the stacks refuse any other region)"; fi

  # 3) CDK bootstrap.
  if aws cloudformation describe-stacks --stack-name CDKToolkit --region "$REGION" >/dev/null 2>&1; then
    pf_pass "CDK bootstrap stack CDKToolkit exists in $REGION"
  else
    pf_fail "CDK bootstrap stack CDKToolkit not found in $REGION" "pnpm exec cdk bootstrap aws://${expected_account:-$account}/$REGION"
  fi

  # 4) Models: profile -> base models -> availability. The model Region check runs once on the resolved ARNs.
  local -a specs=() resolved_arns=()
  specs+=("modelArn|${MODEL_ARN:-${MODEL_PROFILE_ID:-$DEFAULT_MODEL_PROFILE_ID}}")
  if [[ -n "${NON_ANSWER_CHECK_MODEL_ARN:-}" ]]; then specs+=("nonAnswerCheckModelArn|$NON_ANSWER_CHECK_MODEL_ARN"); fi
  local spec name ident profile arn bases base avail auth ent agr reg life anthropic=0
  for spec in "${specs[@]}"; do
    name="${spec%%|*}"; ident="${spec#*|}"
    if ! profile="$(aws bedrock get-inference-profile --inference-profile-identifier "$ident" --region "$REGION" --output json 2>/dev/null)"; then
      pf_fail "$name: cannot resolve inference profile $ident" "enable Bedrock model access, or pass MODEL_ARN=<profile arn> (and NON_ANSWER_CHECK_MODEL_ARN) of an existing profile; needs bedrock:GetInferenceProfile"
      continue
    fi
    arn="$(pf_json inferenceProfileArn <<<"$profile")"
    resolved_arns+=("$name=${arn:-$ident}")
    bases="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const m=JSON.parse(s).models??[];console.log([...new Set(m.map(x=>String(x.modelArn).split("foundation-model/")[1]).filter(Boolean))].join("\n"))})' <<<"$profile")"
    if [[ -z "$bases" ]]; then
      pf_fail "$name: profile $ident lists no base models" "check the profile in the Bedrock console; pass a different MODEL_ARN"
      continue
    fi
    while IFS= read -r base; do
      if [[ "$base" == anthropic.* ]]; then anthropic=1; fi
      if ! avail="$(aws bedrock get-foundation-model-availability --model-id "$base" --region "$REGION" --output json 2>/dev/null)"; then
        pf_fail "$name: cannot read availability of $base" "needs bedrock:GetFoundationModelAvailability; check the model id in the Bedrock console"
        continue
      fi
      auth="$(pf_json authorizationStatus <<<"$avail")"; ent="$(pf_json entitlementAvailability <<<"$avail")"
      agr="$(pf_json agreementAvailability.status <<<"$avail")"; reg="$(pf_json regionAvailability <<<"$avail")"
      if [[ "$auth" == "AUTHORIZED" && "$ent" == "AVAILABLE" && "$agr" == "AVAILABLE" ]]; then
        pf_pass "$name: $base usable (regionAvailability ${reg:-unknown}, reported only: profile-only models can differ)"
      else
        pf_fail "$name: $base not usable (authorization ${auth:-?}, entitlement ${ent:-?}, agreement ${agr:-?})" "enable access to $base in the Bedrock console (Model catalog), or accept its agreement in AWS Marketplace; Anthropic models also need the use case below"
      fi
      # Lifecycle: Bedrock can refuse a LEGACY model outright even when availability says AVAILABLE,
      # so LEGACY is a FAIL, not a WARN.
      if ! out="$(aws bedrock get-foundation-model --model-identifier "$base" --region "$REGION" --output json 2>/dev/null)"; then
        pf_fail "$name: cannot read lifecycle of $base" "needs bedrock:GetFoundationModel; check the model id in the Bedrock console"
        continue
      fi
      life="$(pf_json modelDetails.modelLifecycle.status <<<"$out")"
      if [[ "$life" == "ACTIVE" ]]; then pf_pass "$name: $base lifecycle ACTIVE"
      else pf_fail "$name: $base is ${life:-of unknown lifecycle}, not ACTIVE" "choose an ACTIVE model: deploy with MODEL_PROFILE_ID=eu.<model>"; fi
    done <<<"$bases"
    # Probe: 1 real Converse call with maxTokens 1 to the profile, because only a call proves the
    # account may invoke it. Opt out with CHECKS_SKIP_MODEL_PROBE=1.
    if [[ "${CHECKS_SKIP_MODEL_PROBE:-}" == 1 ]]; then
      pf_warn "$name: model probe skipped (CHECKS_SKIP_MODEL_PROBE=1)" "the first /query is then the first real test of the model"
    elif out="$(aws bedrock-runtime converse --model-id "${arn:-$ident}" --messages '[{"role":"user","content":[{"text":"Hi"}]}]' --inference-config '{"maxTokens":1}' --region "$REGION" --output json 2>&1 >/dev/null)"; then
      pf_pass "$name: probe of ${arn:-$ident} answered (cost about 1 output token; skip with CHECKS_SKIP_MODEL_PROBE=1)"
    else
      pf_fail "$name: probe of ${arn:-$ident} refused: $(printf '%s\n' "$out" | awk 'NF{l=$0} END{print l}')" "choose an ACTIVE model: deploy with MODEL_PROFILE_ID=eu.<model>; or fix the access the message names (bedrock:InvokeModel on the profile)"
    fi
  done

  # 4c) The tagged application inference profile. CDK creates it in RagRetrievalStack as a
  #     copy of modelArn, so nobody makes it by hand. After a deploy, the stack must hold it: without
  #     it model spend is untagged and the budget cannot see it. WARN only; the next deploy creates it.
  if [[ "${MODEL_ARN:-}" == *:application-inference-profile/* ]]; then
    pf_pass "modelArn is an application inference profile; the stack uses it as it is (no stack profile)"
  elif ! out="$(aws cloudformation describe-stack-resources --stack-name RagRetrievalStack --region "$REGION" --output json 2>/dev/null)"; then
    pf_pass "no RagRetrievalStack yet (first deploy): CDK creates the tagged application inference profile"
  else
    local stack_profile
    stack_profile="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=(JSON.parse(s).StackResources??[]).find(x=>x.ResourceType==="AWS::Bedrock::ApplicationInferenceProfile");if(r)console.log(r.PhysicalResourceId)}catch{}})' <<<"$out")"
    if [[ -n "$stack_profile" ]]; then pf_pass "RagRetrievalStack holds its tagged application inference profile $stack_profile"
    else pf_warn "RagRetrievalStack has no application inference profile: model spend is untagged" "deploy again with --deploy; CDK creates the profile from modelArn"; fi
  fi

  # 5) Anthropic use case (one-time per account; needed for Anthropic models before Claude Opus 4.7).
  if [[ "$anthropic" == 1 ]]; then
    if aws bedrock get-use-case-for-model-access --region "$REGION" >/dev/null 2>&1; then
      pf_pass "Anthropic use case is on file"
    else
      pf_fail "Anthropic use case not submitted" "aws bedrock put-use-case-for-model-access --region $REGION --form-data <base64 form>, or submit it once in the Bedrock console (Model catalog, Anthropic)"
    fi
  fi

  # 6) Model Region check: reuse check_model_region. The EU guardrail profile (Standard tier)
  #    is checked too; its ARN comes from guardrailProfileArn in infra/model-region-check.ts.
  if [[ ${#resolved_arns[@]} -gt 0 ]]; then
    local guardrail_arn
    guardrail_arn="$(pnpm exec tsx -e 'import { guardrailProfileArn } from "./infra/model-region-check.ts"; console.log(guardrailProfileArn(process.argv[1], process.argv[2]))' "$REGION" "${expected_account:-$account}")"
    resolved_arns+=("guardrailProfile=$guardrail_arn")
    if out="$(check_model_region "${resolved_arns[@]}" 2>&1)"; then
      pf_pass "model Region check: every destination region is allowed"
    else
      pf_fail "model Region check: $(printf '%s' "$out" | tail -n 1)" "use an eu. inference profile whose destination regions are all in infra/model-region-check.ts"
    fi
  fi

  # 7) Alert email.
  if [[ "$email" == *?@?* ]]; then pf_pass "opsAlertEmail is set"
  else pf_fail "opsAlertEmail is not set" "pass --context opsAlertEmail=you@example.com or export OPS_ALERT_EMAIL (without it alarms have nowhere to go)"; fi

  # 7b) Alert delivery (failure mode O1): AWS delivers nothing to an email subscription until the
  #     recipient confirms it. Only a redeploy can check: on a first deploy the topic does not exist yet.
  local topic subs
  if ! out="$(aws sns list-topics --region "$REGION" --output json 2>/dev/null)"; then
    pf_warn "cannot list SNS topics (aws sns list-topics denied)" "needs sns:ListTopics; check that the ops alert email subscription is confirmed in the SNS console"
  else
    topic="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const t=(JSON.parse(s).Topics??[]).find(x=>/:RagIngestionStack-OpsAlerts/.test(x.TopicArn));if(t)console.log(t.TopicArn)}catch{}})' <<<"$out")"
    if [[ -z "$topic" ]]; then pf_pass "no OpsAlerts topic yet (first deploy)"
    elif ! subs="$(aws sns list-subscriptions-by-topic --topic-arn "$topic" --region "$REGION" --output json 2>/dev/null)"; then
      pf_warn "cannot list subscriptions of ${topic##*:} (aws sns list-subscriptions-by-topic denied)" "needs sns:ListSubscriptionsByTopic; check that the ops alert email subscription is confirmed in the SNS console"
    else
      case "$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const e=(JSON.parse(s).Subscriptions??[]).filter(x=>x.Protocol==="email");console.log(e.some(x=>x.SubscriptionArn==="PendingConfirmation")?"pending":e.length?"confirmed":"none")}catch{console.log("none")}})' <<<"$subs")" in
        pending) pf_warn "ops alert email subscription on ${topic##*:} is PendingConfirmation: alarms reach nobody" "click the AWS Notifications email (subject \"AWS Notification - Subscription Confirmation\") sent to the opsAlertEmail address" ;;
        confirmed) pf_pass "ops alert email subscription is confirmed" ;;
        *) pf_warn "${topic##*:} has no email subscription: alarms reach nobody" "deploy with --context opsAlertEmail=you@example.com, then click the AWS Notifications email" ;;
      esac
    fi
  fi

  # 8) Cost-allocation tag. AWS lists a tag key only after tagged resources exist, so on a first
  #    deploy (none of our stacks exists) an inactive tag is a WARN: activate it after the deploy. Once a
  #    stack exists the tag is listable, and an inactive tag is a FAIL: both budgets match no spend and the
  #    monthly stop cannot fire. In an Organization only the management account can activate it.
  local stacks_exist=0 stack_name
  for stack_name in RagIngestionStack RagRetrievalStack; do
    if aws cloudformation describe-stacks --stack-name "$stack_name" --region "$REGION" >/dev/null 2>&1; then stacks_exist=1; fi
  done
  # A failed read (for example a member account that may not read Billing data) proves nothing: WARN.
  local tag_status
  if out="$(aws ce list-cost-allocation-tags --tag-keys project --region us-east-1 --output json 2>/dev/null)"; then
    tag_status="$(pf_json CostAllocationTags.0.Status <<<"$out")"
  else tag_status="UNREADABLE"; fi
  if [[ "$tag_status" == "Active" ]]; then pf_pass "cost-allocation tag project is Active"
  elif [[ "$tag_status" == "UNREADABLE" ]]; then
    pf_warn "cost-allocation tag project: status could not be read (ce list-cost-allocation-tags failed)" "check it in the account that pays the bill: Billing, Cost allocation tags, User-defined; the budgets match no spend until project is Active"
  elif [[ $stacks_exist -eq 1 ]]; then
    pf_fail "cost-allocation tag project is not Active: the budgets match no spend and the monthly stop cannot fire" "activate project in Billing, Cost allocation tags, User-defined (the management account in an Organization); see DEPLOYER.md step 10"
  else
    pf_warn "cost-allocation tag project is not Active (first deploy: no stack exists yet)" "AWS shows the tag only after tagged resources exist; activate it after the first deploy in Billing, Cost allocation tags (the management account in an Organization). From then on this check fails until it is Active"
  fi

  # 9) Cost Anomaly monitor: an account holds 1 AWS-services monitor, so a second
  #    one fails the deploy with "Limit exceeded". CE is global. Denied CE access is a WARN: not every role may call it.
  local anomaly_arn org_mgmt existing
  anomaly_arn="$(pf_context anomalyMonitorArn "${ANOMALY_MONITOR_ARN:-}" "$@")"
  org_mgmt="$(pf_context organizationManagementAccount "${ORGANIZATION_MANAGEMENT_ACCOUNT:-}" "$@")"
  if ! out="$(aws ce get-anomaly-monitors --region us-east-1 --output json 2>/dev/null)"; then
    pf_warn "cannot list Cost Anomaly monitors (aws ce get-anomaly-monitors denied)" "needs ce:GetAnomalyMonitors; run it yourself before the deploy: an account can hold only 1 AWS-services monitor"
  else
    existing="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const m=(JSON.parse(s).AnomalyMonitors??[]).find(x=>x.MonitorType==="DIMENSIONAL"&&x.MonitorDimension==="SERVICE");if(m)console.log(m.MonitorArn)}catch{}})' <<<"$out")"
    if [[ -z "$existing" ]]; then pf_pass "no AWS-services Cost Anomaly monitor exists yet"
    elif [[ -n "$anomaly_arn" || "$org_mgmt" == "true" ]]; then pf_pass "Cost Anomaly monitor: existing AWS-services monitor is handled (anomalyMonitorArn or organizationManagementAccount is set)"
    else pf_fail "the account already holds an AWS-services Cost Anomaly monitor: $existing" "pass --context anomalyMonitorArn=$existing (the stack then subscribes to it instead of creating a second monitor)"; fi
  fi

  if [[ $pf_failed -gt 0 ]]; then printf 'pre-deploy checks: %d failed\n' "$pf_failed"; return 1; fi
  printf 'pre-deploy checks: all checks passed\n'
}

# The Owner email must reach CDK as --context opsAlertEmail (CDK ignores the variable). Fail on a
# conflict before any AWS call. The message names the settings, never the values.
ctx_email="$(pf_context opsAlertEmail "" "$@")"
if [[ -n "${OPS_ALERT_EMAIL:-}" && -n "$ctx_email" && "$ctx_email" != "$OPS_ALERT_EMAIL" ]]; then
  echo "ERROR: OPS_ALERT_EMAIL and --context opsAlertEmail differ. Set one of them, or make them equal." >&2
  exit 1
fi

# --checks runs the checks and stops; --deploy runs them first and refuses to continue on a FAIL.
for pf_arg in "$@"; do
  if [[ "$pf_arg" == "--checks" ]]; then
    pre_deploy_checks "$@" && exit 0
    exit 1
  fi
done
for pf_arg in "$@"; do
  if [[ "$pf_arg" == "--deploy" ]]; then
    pre_deploy_checks "$@" || { echo "ERROR: pre-deploy checks failed; fix the lines above, then run again." >&2; exit 1; }
    echo
    break
  fi
done

# Fail early with a clear message if credentials are not resolvable (the classic cdk
# "Unable to resolve AWS account" trap). AWS_PROFILE or exported creds must be present.
if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "ERROR: AWS credentials not resolvable. Export them first, e.g.:" >&2
  echo '  eval "$(aws configure export-credentials --profile <your-profile> --format env)"' >&2
  echo "or run with AWS_PROFILE=<your-profile> $0" >&2
  exit 1
fi

# 1) Model ARN, read live from Bedrock: never type an inference-profile ARN. Looks up MODEL_PROFILE_ID
#    (default DEFAULT_MODEL_PROFILE_ID); set MODEL_ARN to skip the lookup. The stack refuses non-EU
#    (global./us./...) profiles.
MODEL_PROFILE_ID="${MODEL_PROFILE_ID:-$DEFAULT_MODEL_PROFILE_ID}"
if [[ -z "${MODEL_ARN:-}" ]]; then
  MODEL_ARN="$(aws bedrock list-inference-profiles --region "$REGION" \
    --query "inferenceProfileSummaries[?inferenceProfileId=='$MODEL_PROFILE_ID'].inferenceProfileArn | [0]" \
    --output text 2>/dev/null || true)"
fi
if [[ -z "$MODEL_ARN" || "$MODEL_ARN" == "None" ]]; then
  echo "ERROR: could not read the $MODEL_PROFILE_ID inference-profile ARN from Bedrock in $REGION." >&2
  echo "       Enable Bedrock model access, or pass MODEL_ARN=<arn> explicitly." >&2
  exit 1
fi

echo "Region:       $REGION"
echo "Model ARN:    $MODEL_ARN"
echo "Stacks:       $STACKS"
echo

echo ">> Model Region check"
check_model_region "modelArn=$MODEL_ARN" ${NON_ANSWER_CHECK_MODEL_ARN:+"nonAnswerCheckModelArn=$NON_ANSWER_CHECK_MODEL_ARN"}
echo

CTX=(--context env=dev --context "modelArn=$MODEL_ARN")
# The dev embedding model is cdk.json context; EMBEDDING_MODEL_ARN overrides it.
[[ -n "${EMBEDDING_MODEL_ARN:-}" ]] && CTX+=(--context "embeddingModelArn=$EMBEDDING_MODEL_ARN")
if [[ -n "${OPS_ALERT_EMAIL:-}" && -z "$ctx_email" ]]; then
  echo "Alert email:  OPS_ALERT_EMAIL passed to CDK as --context opsAlertEmail"
  CTX+=(--context "opsAlertEmail=$OPS_ALERT_EMAIL")
fi
if [[ -n "${NON_ANSWER_CHECK_MODEL_ARN:-}" ]]; then
  echo "Non-answer check model:  $NON_ANSWER_CHECK_MODEL_ARN"
  CTX+=(--context "nonAnswerCheckModelArn=$NON_ANSWER_CHECK_MODEL_ARN")
fi

MODE="diff"
APPROVAL="any-change"
EXTRA=()
for arg in "$@"; do
  if [[ "$arg" == "--deploy" ]]; then MODE="deploy"; elif [[ "$arg" == "--yes" ]]; then APPROVAL="never"; else EXTRA+=("$arg"); fi
done

if [[ "$MODE" == "deploy" ]]; then
  echo ">> cdk deploy $STACKS (with the required context)"
  pnpm exec cdk deploy $STACKS --require-approval "$APPROVAL" "${CTX[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
  echo
  echo ">> Quick check the deployed endpoint:"
  # Match the output by PREFIX, not the full auto-generated key: CDK appends a path-derived hash
  # (QueryApiEndpoint0403CC38) that changes if the construct is ever renamed or moved. A pasted
  # command that silently returns "None" is worse than one that fails loudly.
  echo '   RAG_BASE_URL="$(aws cloudformation describe-stacks --region '"$REGION"' \'
  echo '     --stack-name RagRetrievalStack \'
  echo '     --query "Stacks[0].Outputs[?starts_with(OutputKey,'"'"'QueryApiEndpoint'"'"')].OutputValue | [0]" --output text)" pnpm run quick-check'
else
  echo ">> cdk diff $STACKS (pass --deploy to actually deploy)"
  pnpm exec cdk diff $STACKS "${CTX[@]}" ${EXTRA[@]+"${EXTRA[@]}"}
fi
