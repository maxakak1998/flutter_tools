#!/bin/bash
# knowle-sjc6cup proof: the docs name the new test and helper, the evidence-runner change stays under the 40-line limit
# (BR-7 of the epic; over it the work is split into a linked bead), and CLAUDE.md stays under its size cap.
set -u
cd "$(dirname "$0")/.." || exit 2
fail=0
for name in temp-daemon-stop-test stress-repeat.sh; do
  for doc in docs/testing.md docs/key-files.md; do
    grep -q "$name" "$doc" || { echo "FAIL: $doc does not name $name"; fail=1; }
  done
done
base=${KG_BASE_REF:-origin/main}
changed=$(git diff "$base" --numstat -- src/pr/evidence.ts | awk '{s += $1 + $2} END {print s + 0}')
[ "$changed" -lt 40 ] || { echo "FAIL: src/pr/evidence.ts changed by $changed lines (limit 40)"; fail=1; }
echo "src/pr/evidence.ts changed by $changed lines"
npx tsx scripts/claude-md-size-test.ts > /dev/null 2>&1 || { echo "FAIL: claude-md-size-test"; fail=1; }
[ "$fail" -eq 0 ] && echo "ok"
exit $fail
