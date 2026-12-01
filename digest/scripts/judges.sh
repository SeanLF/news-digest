#!/bin/sh
# The in-container half of `make judges`, which writes the run's configs (gate/$RUN.yaml on the digest,
# gate/$RUN.planted.yaml on the control fixture's planted copy) and passes the rest as the variables below.
# The negative control measures the judge, not the issue, so it runs once per judge version
# (src/cli/control.ts): a judge with a passing control for its key in ../evals/results/controls.jsonl skips
# the planted pass, and FORCE_CONTROL=1 runs it anyway. promptfoo keeps each eval in a database under
# /app/data/promptfoo (PROMPTFOO_CONFIG_DIR), one directory per fixture and set of judge keys, so RESUME=1
# reruns only the judgements the last run on this fixture errored on or never reached (promptfoo's own
# --retry-errors and --resume, which replay the stored config, --no-cache and --repeat included).
set -u
cd "$(dirname "$0")/.."
: "${RUN:?}" "${OUT:?}" "${FX:?}" "${CFX:?}" "${EVAL_SHA:?}" "${CODEX_VERSION:?}"
REPS=${REPS:-5} PLANTED_REPS=${PLANTED_REPS:-3} PROVIDERS=${PROVIDERS:-} RESUME=${RESUME:-} FORCE_CONTROL=${FORCE_CONTROL:-}
CONTROLS=${CONTROLS:-../evals/results/controls.jsonl}
pf=/app/evals/node_modules/.bin/promptfoo

pass() {
  db=$1 out=$2
  shift 2
  mkdir -p "$db"
  if [ -n "$RESUME" ] && [ -f "$db/promptfoo.db" ]; then
    PROMPTFOO_CONFIG_DIR=$db $pf eval --retry-errors
    PROMPTFOO_CONFIG_DIR=$db $pf eval --resume
  else
    PROMPTFOO_CONFIG_DIR=$db $pf eval "$@"
  fi
  PROMPTFOO_CONFIG_DIR=$db $pf export eval latest -o "$out"
}

plan=$(node dist/cli/control.js plan --fixture "$CFX" --reps "$PLANTED_REPS" --controls "$CONTROLS" --pin "codex=$CODEX_VERSION" \
  ${PROVIDERS:+--providers "$PROVIDERS"} ${FORCE_CONTROL:+--force} --out "$OUT-control-plan.json") || exit 2
tag=$(echo "$plan" | sed -n 1p)
need=$(echo "$plan" | sed -n 2p)
state=/app/data/promptfoo/judges-$(echo "$FX" | tr / -)-$tag

pass "$state/clean" "$OUT.json" -c "gate/$RUN.yaml" --repeat "$REPS" -j 1 --no-cache ${PROVIDERS:+--filter-providers "$PROVIDERS"}
planted=
if [ -n "$need" ]; then
  pass "$state/control" "$OUT-planted.json" -c "gate/$RUN.planted.yaml" --repeat "$PLANTED_REPS" -j 1 --no-cache --filter-providers "$need"
  planted=$OUT-planted.json
fi
node dist/cli/control.js settle --plan "$OUT-control-plan.json" --controls "$CONTROLS" ${planted:+--planted "$planted"} \
  --sha "$EVAL_SHA" --out "$OUT-control.json" || exit 2
node dist/cli/agreement.js "../evals/fixtures/gate/$FX" "$OUT.json" "$OUT-control.json" "$REPS" "$OUT-report.json"
rc=$?
v=fail
[ $rc = 0 ] && v=pass
node dist/cli/ledger.js --eval judges --config "gate/judges.yaml:$FX" --sha "$EVAL_SHA" --verdict $v \
  --note "data/$(basename "$OUT")-report.json${RESUME:+, resumed}" --control "$OUT-control.json" "$OUT.json" $planted
exit $rc
