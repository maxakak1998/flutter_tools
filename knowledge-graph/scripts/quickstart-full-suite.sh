#!/usr/bin/env bash
# Proof row EV-12 of the quick start change: the full parallel suite passes with no FLAKY or REAL line, and
# scripts/quickstart-docs-test.ts is among the passing files. One command for `kg change evidence run`, which refuses shell code.
LOG="${KG_QS_SUITE_LOG:-/tmp/qs-suite.log}"
cd "$(dirname "$0")/.." || exit 2
bash scripts/run-suite-parallel.sh 2>&1 | tee "$LOG"
status=${PIPESTATUS[0]}
if grep -E '^(FLAKY|REAL) ' "$LOG"; then exit 1; fi
grep -q '^PASS scripts/quickstart-docs-test.ts' "$LOG" || { echo "quickstart-docs-test.ts did not pass"; exit 1; }
exit "$status"
