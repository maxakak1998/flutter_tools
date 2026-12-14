#!/usr/bin/env bash
# Run test files one after another with `npx tsx`: scripts/run-tests.sh [FILE...]
# No argument: every scripts/*-test.ts, sorted. Prints `PASS <file> <seconds>s` or `FAIL <file> <seconds>s` per
# file, never stops at a failure, exits 1 when any file failed. Each file's output goes to a log under one
# temporary folder (its path is printed once). Works with bash 3.2 (no mapfile, no globstar).
cd "$(dirname "$0")/.." || exit 2

if [ "$#" -gt 0 ]; then
  files=("$@")
else
  files=()
  for f in scripts/*-test.ts; do files+=("$f"); done
fi

logs=$(mktemp -d "${TMPDIR:-/tmp}/kg-tests.XXXXXX")
echo "logs: $logs"
failed=0
for f in "${files[@]}"; do
  start=$SECONDS
  if npx tsx "$f" >"$logs/$(basename "$f").log" 2>&1; then
    echo "PASS $f $((SECONDS - start))s"
  else
    echo "FAIL $f $((SECONDS - start))s"
    failed=1
  fi
done
exit "$failed"
