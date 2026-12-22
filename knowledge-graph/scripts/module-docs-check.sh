#!/usr/bin/env bash
# The docs of the coverage gate (Epic knowle-8py7a86, R-12) name what they must. Usage: bash scripts/module-docs-check.sh
cd "$(dirname "$0")/.." || exit 2
fail=0
need() { grep -q -- "$2" "$1" || { echo "FAIL $1 does not name $2"; fail=1; }; }
for w in 'modules.coverage' 'O0' 'O2' 'O3' '--check'; do need .claude/rules/module-awareness.md "$w"; done
for w in '--check' 'Module map'; do need docs/cli.md "$w"; done
need docs/key-files.md 'src/pr/module-coverage.ts'
for w in module-coverage-test doctor-module-line-test arch-map-test; do need docs/testing.md "$w"; done
[ "$fail" = 0 ] && echo "ok: the coverage gate docs name what they must"
exit "$fail"
