#!/usr/bin/env bash
# Proof commands of the packet hook-injections (knowle-qkylt3j): `bash scripts/hook-injections-ev.sh <1..7|13>` runs the
# command of that EV row (EV-1 .. EV-7, EV-13), run from knowledge-graph/.
set -euo pipefail
t() { npx tsx "scripts/$1.ts"; }
case "${1:-}" in
  1) npm run build && t hook-block-test ;;
  2) npm run build && t goal-test ;;
  3) npm run build && t session-pointer-test && t session-test ;;
  4) npm run build && t hook-size-test ;;
  5) npm run build && t consult-push-test && t shell-edit-hook-test && t pr-prime-test && t module-prime-test && t links-prime-related-test && t protocol-test ;;
  6) npm run build && t hook-robust-test ;;
  7) npm run build && t team-onboarding-test && t goal-epic-test ;;
  13)
    grep -q "standing rules" docs/tools.md && grep -q -- "--rules" docs/cli.md && grep -q "named beads" .claude/rules/sessions-goals.md \
      && grep -q "<kg hook" .claude/rules/sessions-goals.md && grep -q "umbrella goal" skills/kg-session-state/SKILL.md \
      && grep -q "hook-block.ts" docs/key-files.md && grep -q "hook-size-test" docs/testing.md \
      && ! grep -q "Beads of this file" .claude/rules/links-push.md && grep -q "transcript_path" .claude/rules/sessions-goals.md \
      && grep -q "in-process teammate" .claude/rules/sessions-goals.md ;;
  *) echo "usage: hook-injections-ev.sh <1-7|13>" >&2; exit 2 ;;
esac
