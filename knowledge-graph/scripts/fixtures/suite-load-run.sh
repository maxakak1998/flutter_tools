#!/usr/bin/env bash
# Test-only helper (timed-tests-2 EV-12): run the suite runner on a list of files three times in a row while twelve
# busy processes keep the processors busy (two more than a ten-processor machine has), and fail when a run fails or
# prints a `FLAKY <file>` or `REAL <file>` line (the runner re-runs a failed file once alone; either word means the file
# failed its first attempt). The logs go to a new temporary folder named on stderr. Usage:
#   bash scripts/fixtures/suite-load-run.sh FILE...
# The first line on stderr is `suite-load-run: pid <pid>; stop it with: kill <pid>`. That kill (also SIGINT or SIGHUP)
# stops the processes below the suite runner, the runner and the burners, each by pid, and exits with 128 plus the signal.
# Each burner ends by itself once this helper's process is gone, so a SIGKILL of the helper leaves no endless process.
# KG_SUITE_SKIP_BUILD=1 skips the helper's own `npm run build` (the name the suite runner already uses).
[ "$#" -ge 1 ] || { echo "usage: suite-load-run.sh FILE..." >&2; exit 2; }
echo "suite-load-run: pid $$; stop it with: kill $$" >&2
logs=$(mktemp -d "${TMPDIR:-/tmp}/suite-load.XXXXXX") || exit 2
prefix=$logs/run
echo "suite-load-run: logs in $logs" >&2
cd "$(dirname "$0")/../.." || exit 2
if [ -z "$KG_SUITE_SKIP_BUILD" ]; then
  npm run build >/dev/null 2>&1 || { echo "suite-load-run: build failed" >&2; exit 2; }
fi

helper=$$
pids=
runner=
for _ in $(seq 12); do
  # A pure shell loop: it ends on the first turn after the helper is gone, whatever way the helper ended.
  ( while kill -0 "$helper" 2>/dev/null; do :; done ) &
  pids="$pids $!"
done

# The pids below $1 (not $1 itself), deepest first.
below() {
  local c
  for c in $(pgrep -P "$1" 2>/dev/null); do below "$c"; echo "$c"; done
}

# Stop the tree below the runner, the runner and the burners, each by pid. A pass repeats while the runner still has
# children, so a process the runner's pool started while the first pass ran is caught by the next one.
stop_all() {
  local p pass kids
  if [ -n "$runner" ]; then
    for pass in 1 2 3 4 5; do
      kids=$(below "$runner")
      [ -n "$kids" ] || break
      for p in $kids; do kill "$p" 2>/dev/null; done
    done
    kill "$runner" 2>/dev/null
  fi
  [ -z "$pids" ] || kill $pids 2>/dev/null
  return 0
}

trap 'stop_all' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

for n in 1 2 3; do
  echo "suite-load-run: run $n of 3, log $prefix-$n.log" >&2
  # In the background, so a signal reaches this shell's trap at once instead of after the runner ends.
  KG_SUITE_SKIP_BUILD=1 bash scripts/run-suite-parallel.sh "$@" > "$prefix-$n.log" 2>&1 &
  runner=$!
  wait "$runner"; rc=$?
  runner=
  [ "$rc" -eq 0 ] || { echo "suite-load-run: run $n failed" >&2; tail -20 "$prefix-$n.log" >&2; exit 1; }
  if grep -E "^(FLAKY|REAL) " "$prefix-$n.log"; then echo "suite-load-run: run $n printed a FLAKY or REAL line" >&2; exit 1; fi
done
echo "suite-load-run: three runs, no FLAKY or REAL line" >&2
