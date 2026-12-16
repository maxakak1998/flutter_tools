#!/usr/bin/env bash
# Test-only helper (timed-tests-2 EV-12): run the suite runner on a list of files three times in a row while twelve
# endless processes keep the processors busy (two more than a ten-processor machine has), and fail when a run fails or
# prints a `FLAKY <file>` or `REAL <file>` line (the runner re-runs a failed file once alone; either word means the file
# failed its first attempt). The logs go to a new temporary folder named on stderr. Usage:
#   bash scripts/fixtures/suite-load-run.sh FILE...
# The burners are always killed on exit.
[ "$#" -ge 1 ] || { echo "usage: suite-load-run.sh FILE..." >&2; exit 2; }
logs=$(mktemp -d "${TMPDIR:-/tmp}/suite-load.XXXXXX") || exit 2
prefix=$logs/run
echo "suite-load-run: logs in $logs" >&2
cd "$(dirname "$0")/../.." || exit 2
npm run build >/dev/null 2>&1 || { echo "suite-load-run: build failed" >&2; exit 2; }
pids=
for _ in $(seq 12); do yes >/dev/null & pids="$pids $!"; done
trap 'kill $pids 2>/dev/null' EXIT
for n in 1 2 3; do
  echo "suite-load-run: run $n of 3, log $prefix-$n.log" >&2
  KG_SUITE_SKIP_BUILD=1 bash scripts/run-suite-parallel.sh "$@" > "$prefix-$n.log" 2>&1 || { echo "suite-load-run: run $n failed" >&2; tail -20 "$prefix-$n.log" >&2; exit 1; }
  if grep -E "^(FLAKY|REAL) " "$prefix-$n.log"; then echo "suite-load-run: run $n printed a FLAKY or REAL line" >&2; exit 1; fi
done
echo "suite-load-run: three runs, no FLAKY or REAL line" >&2
