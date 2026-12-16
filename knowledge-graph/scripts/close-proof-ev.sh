#!/usr/bin/env bash
# Proof commands of the packet close-proof (knowle-z2lrhvq): `bash scripts/close-proof-ev.sh <1..5|8>` runs the command of that
# EV row (EV-1 .. EV-5, EV-8), run from knowledge-graph/. The evidence runner takes one command, so the rows that chain
# several test files live here.
set -euo pipefail
t() { npx tsx "scripts/$1.ts"; }
case "${1:-}" in
  1) npm run build && t close-consent-test ;;
  2) npm run build && t close-gate-test && t close-consent-gate-test ;;
  3) npm run build && t pr-steps-test && t step-beads-test ;;
  4) npm run build && t pr-urgent-test && t goal-test && t envelope-test ;;
  5)
    npm run build && t artifacts-test && t team-onboarding-test && t change-flow-words-test \
      && grep -q "Close without proof" docs/tools.md && grep -q "Close without proof" docs/cli.md \
      && grep -q "Drop and close without proof" docs/cli.md && grep -q "Close without proof" .claude/rules/links-push.md \
      && grep -q "Close without proof" skills/kg-beads/SKILL.md && grep -q "Close without proof" skills/kg-work/SKILL.md ;;
  8) npm run build && t close-gate-test && t promises-test ;;
  *) echo "usage: close-proof-ev.sh <1-5|8>" >&2; exit 2 ;;
esac
