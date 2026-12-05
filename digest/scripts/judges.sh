#!/bin/sh
# The in-container half of `mise run eval:judges`, which writes the run's configs (gate/$RUN.yaml on the digest,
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

# promptfoo exits 100 when an assertion fails, which a judgement may; anything else means the eval itself
# did not run, and no earlier eval's results may stand in for it.
ran() { [ "$1" = 0 ] || [ "$1" = 100 ]; }

latest() { [ -f "$1/promptfoo.db" ] && PROMPTFOO_CONFIG_DIR=$1 $pf list evals --ids-only -n 1 2>/dev/null | grep -o 'eval-[A-Za-z0-9:_-]*' | head -n 1; }

# A fresh eval must record a new eval id, which is what gets exported, and marks its database unfinished until the run's verdict
# says every rep is in; RESUME=1 works only on an unfinished database, on the eval it names, and exports
# that eval, never whatever happens to be the latest.
pass() {
  db=$1 out=$2
  shift 2
  mkdir -p "$db"
  rm -f "$out"
  if [ -n "$RESUME" ]; then
    [ -f "$db/unfinished" ] || { echo "judges: nothing to resume in $db; the last run on it finished" >&2; return 1; }
    id=$(latest "$db")
    [ "$id" = "$(cat "$db/unfinished")" ] || { echo "judges: $db's latest eval is not the unfinished one" >&2; return 1; }
    PROMPTFOO_CONFIG_DIR=$db $pf eval --retry-errors
    ran $? || return 1
    PROMPTFOO_CONFIG_DIR=$db $pf eval --resume "$id"
    ran $? || return 1
    PROMPTFOO_CONFIG_DIR=$db $pf export eval "$id" -o "$out" || return 1
  else
    before=$(latest "$db")
    PROMPTFOO_CONFIG_DIR=$db $pf eval "$@"
    ran $? || return 1
    id=$(latest "$db")
    [ -n "$id" ] && [ "$id" != "$before" ] || { echo "judges: promptfoo recorded no new eval in $db" >&2; return 1; }
    echo "$id" > "$db/unfinished"
    PROMPTFOO_CONFIG_DIR=$db $pf export eval "$id" -o "$out" || return 1
  fi
  [ -s "$out" ] || { echo "judges: the eval in $db wrote no results" >&2; return 1; }
}

plan=$(node src/cli/control.ts plan --fixture "$CFX" --reps "$PLANTED_REPS" --controls "$CONTROLS" --pin "codex=$CODEX_VERSION" \
  ${PROVIDERS:+--providers "$PROVIDERS"} ${FORCE_CONTROL:+--force} --out "$OUT-control-plan.json") || exit 2
tag=$(echo "$plan" | sed -n 1p)
need=$(echo "$plan" | sed -n 2p)
state=/app/data/promptfoo/judges-$(echo "$FX" | tr / -)-$tag

pass "$state/clean" "$OUT.json" -c "gate/$RUN.yaml" --repeat "$REPS" -j 1 --no-cache ${PROVIDERS:+--filter-providers "$PROVIDERS"} || exit 2
planted=
if [ -n "$need" ]; then
  pass "$state/control" "$OUT-planted.json" -c "gate/$RUN.planted.yaml" --repeat "$PLANTED_REPS" -j 1 --no-cache --filter-providers "$need" || exit 2
  planted=$OUT-planted.json
fi
node src/cli/control.ts settle --plan "$OUT-control-plan.json" --controls "$CONTROLS" ${planted:+--planted "$planted"} \
  --sha "$EVAL_SHA" --out "$OUT-control.json" || exit 2
node src/cli/agreement.ts "../evals/fixtures/gate/$FX" "$OUT.json" "$OUT-control.json" "$REPS" "$OUT-report.json"
rc=$?
v=fail
[ $rc = 0 ] && v=pass
grep -q '"verdict": "incomplete"' "$OUT-report.json" 2>/dev/null || rm -f "$state/clean/unfinished" "$state/control/unfinished"
node src/cli/ledger.ts --eval judges --config "gate/judges.yaml:$FX" --sha "$EVAL_SHA" --verdict $v \
  --note "data/$(basename "$OUT")-report.json${RESUME:+, resumed}" --control "$OUT-control.json" "$OUT.json" $planted
exit $rc
