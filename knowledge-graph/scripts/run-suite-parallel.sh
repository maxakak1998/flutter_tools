#!/usr/bin/env bash
# Run the test suite 4 files at a time: scripts/run-suite-parallel.sh [FILE...]
# Runs `npm run build` once (exit 2 when it fails; KG_SUITE_SKIP_BUILD=1 skips it), then every scripts/*-test.ts (or the files given) through a
# continuous 4-wide pool (a free slot takes the next file at once; no batches, no ordering, no per-file timeout).
# Prints `logs: <dir>`, then per file `PASS|FAIL <file> <seconds>s <passed>/<failed>` (`-` when the file prints no
# Results line). Each failed file is then re-run once, alone: `FLAKY <file>` when it passes, `REAL <file>` (followed by the last 80 lines of its re-run log, indented by 4 spaces) when it
# fails again. Ends with `WALL <seconds>s` (build and re-runs included). Exits 1 when any failure is real, or when
# KG_SUITE_MAX_WALL=<seconds> is set and the wall time reached it (`OVER <seconds>s >= <limit>s`), 0 otherwise.
# The re-runs go in the order the first runs finished (the order of failed.list), not the given order.
# A given file that got no PASS or FAIL line (the pool never started it) is reported `NOT RUN <name>` in the given order, before the
# re-runs, and the runner then exits 2, which wins over 1: an incomplete suite is not a verdict.
# KG_SUITE_SKIP=<list> (no file arguments only) leaves out the files of a skip list and prints `SKIP <file> <reason>` for each first;
# a line without a reason or naming a missing file exits 2 before anything runs (see scripts/ci-skip.txt).
# When no test file is left to run (the skip list names them all) it prints `no test files to run` and exits 2, before `logs:` and the build.
# Works with bash 3.2 (no mapfile, no wait -n).
SEP='|'   # the name and the path are joined by a bar in one entry
lines=()      # "<name printed><SEP><absolute path>": an argument is relative to where the runner was started
for a in "$@"; do
  case "$a" in /*) lines+=("$a$SEP$a") ;; *) lines+=("$a$SEP$PWD/$a") ;; esac
done
cd "$(dirname "$0")/.." || exit 2
if [ "$#" -eq 0 ]; then
  # KG_SUITE_SKIP=<file>: a skip list, read only here (never with file arguments), relative to the package folder or absolute.
  # Every line is checked before any test runs: `scripts/<name>-test.ts <reason>`; blank lines and `#` lines are ignored.
  skipped=()
  if [ -n "$KG_SUITE_SKIP" ]; then
    [ -f "$KG_SUITE_SKIP" ] || { echo "skip list not found: $KG_SUITE_SKIP"; exit 2; }
    n=0
    while IFS= read -r line || [ -n "$line" ]; do
      n=$((n + 1))
      case "$line" in ''|'#'*) continue ;; esac
      read -r sf reason <<<"$line"
      [ -n "$reason" ] || { echo "skip list $KG_SUITE_SKIP line $n: no reason: $line"; exit 2; }
      [ -f "$sf" ] || { echo "skip list $KG_SUITE_SKIP line $n: file does not exist: $sf"; exit 2; }
      skipped+=("$sf $reason")
    done <"$KG_SUITE_SKIP"
    for e in "${skipped[@]}"; do echo "SKIP $e"; done
  fi
  for f in scripts/*-test.ts; do
    skip=0
    for e in "${skipped[@]}"; do [ "${e%% *}" = "$f" ] && skip=1; done
    [ "$skip" -eq 1 ] || lines+=("$f$SEP$PWD/$f")
  done
fi

# An empty list (every file skipped) is no verdict: without this check printf feeds xargs one empty item and the run ends 0 with zero tests.
[ "${#lines[@]}" -gt 0 ] || { echo "no test files to run"; exit 2; }

wall_start=$SECONDS
logs=$(mktemp -d "${TMPDIR:-/tmp}/kg-suite.XXXXXX")
echo "logs: $logs"
if [ -z "$KG_SUITE_SKIP_BUILD" ]; then
  npm run build >"$logs/build.log" 2>&1 || { echo "build failed: see $logs/build.log"; exit 2; }
fi

# run_one "<name><SEP><path>": one file, one result line; a first-run failure is queued for the re-run
run_one() {
  local name="${1%%$SEP*}" path="${1#*$SEP}" log start rc counts
  log="$LOGS/$(basename "$name").log"
  start=$SECONDS
  if npx tsx "$path" >"$log" 2>&1; then rc=0; else rc=1; fi
  counts=$(sed -n 's/.*Results: \([0-9]*\) passed, \([0-9]*\) failed.*/\1\/\2/p' "$log" | tail -1)
  [ -n "$counts" ] || counts="-"
  if [ "$rc" -eq 0 ]; then
    echo "PASS $name $((SECONDS - start))s $counts"
  else
    echo "FAIL $name $((SECONDS - start))s $counts"
    echo "$1" >>"$LOGS/failed.list"
  fi
  echo "$1" >>"$LOGS/ran.list"
  return 0
}
export -f run_one
export SEP
export LOGS="$logs"

# NUL-separated, one entry per call: no replace-mode 255-byte limit (BSD xargs -I) and a space stays inside its entry
: >"$logs/ran.list"
printf '%s\0' "${lines[@]}" | xargs -0 -n 1 -P 4 bash -c 'run_one "$1"' _

notrun=0
for entry in "${lines[@]}"; do
  grep -Fxq -- "$entry" "$logs/ran.list" || { echo "NOT RUN ${entry%%$SEP*}"; notrun=1; }
done

real=0
if [ -s "$logs/failed.list" ]; then
  while IFS= read -r entry; do
    name="${entry%%$SEP*}"; path="${entry#*$SEP}"
    if npx tsx "$path" >"$logs/$(basename "$name").rerun.log" 2>&1; then echo "FLAKY $name"; else echo "REAL $name"; tail -n 80 "$logs/$(basename "$name").rerun.log" | sed 's/^/    /'; real=1; fi
  done <"$logs/failed.list"
fi
wall=$((SECONDS - wall_start))
echo "WALL ${wall}s"
if [ -n "$KG_SUITE_MAX_WALL" ] && [ "$wall" -ge "$KG_SUITE_MAX_WALL" ]; then echo "OVER ${wall}s >= ${KG_SUITE_MAX_WALL}s"; real=1; fi
[ "$notrun" -eq 1 ] && exit 2
exit "$real"
