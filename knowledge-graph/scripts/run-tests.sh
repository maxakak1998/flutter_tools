#!/usr/bin/env bash
# Run test files one after another with `npx tsx`: scripts/run-tests.sh [FILE...]
# No argument: every scripts/*-test.ts, sorted. Prints `PASS <file> <seconds>s` or `FAIL <file> <seconds>s` per
# file (a FAIL line is followed by the last 80 lines of that file's log, indented by 4 spaces), never stops at a failure, exits 1 when any file failed. Each file's output goes to a log under one
# temporary folder (its path is printed once). Works with bash 3.2 (no mapfile, no globstar).
files=()      # names printed
paths=()      # absolute paths run: an argument is relative to where the runner was started, not to the repository
for a in "$@"; do
  files+=("$a")
  case "$a" in /*) paths+=("$a") ;; *) paths+=("$PWD/$a") ;; esac
done
cd "$(dirname "$0")/.." || exit 2
if [ "$#" -eq 0 ]; then
  for f in scripts/*-test.ts; do files+=("$f"); paths+=("$f"); done
fi

logs=$(mktemp -d "${TMPDIR:-/tmp}/kg-tests.XXXXXX")
echo "logs: $logs"
failed=0
for i in "${!files[@]}"; do
  f="${files[$i]}"
  start=$SECONDS
  if npx tsx "${paths[$i]}" >"$logs/$(basename "$f").log" 2>&1; then
    echo "PASS $f $((SECONDS - start))s"
  else
    echo "FAIL $f $((SECONDS - start))s"
    tail -n 80 "$logs/$(basename "$f").log" | sed 's/^/    /'
    failed=1
  fi
done
exit "$failed"
