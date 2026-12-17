#!/bin/bash
# Run one test file repeatedly under CPU load: the stress profile of epic knowle-sjc6cup (2 x the core count of
# `yes > /dev/null` burners, started before the first run and killed on exit).
# usage: bash scripts/stress-repeat.sh <test file> <runs>
# One line per run: `run <n> exit <code> <seconds>s`; the full output of run n goes to $KG_STRESS_LOGS/<name>-<n>.log
# (default: a new folder under the temp dir, printed first). Exit 1 when any run failed.
set -u
test_file=${1:?usage: stress-repeat.sh <test file> <runs>}
runs=${2:?usage: stress-repeat.sh <test file> <runs>}
cores=$(sysctl -n hw.ncpu 2>/dev/null || nproc)
burners=$((2 * cores))
logs=${KG_STRESS_LOGS:-$(mktemp -d "${TMPDIR:-/tmp}/kg-stress-XXXXXX")}
mkdir -p "$logs"
cd "$(dirname "$0")/.." || exit 2
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null; done; }
trap cleanup EXIT
for _ in $(seq 1 "$burners"); do yes > /dev/null & pids+=($!); done
echo "stress: $burners burners on $cores cores, logs in $logs"
bad=0
for n in $(seq 1 "$runs"); do
  start=$(date +%s)
  npx tsx "$test_file" > "$logs/$(basename "$test_file" .ts)-$n.log" 2>&1
  code=$?
  [ "$code" -ne 0 ] && bad=1
  echo "run $n exit $code $(( $(date +%s) - start ))s"
done
exit $bad
