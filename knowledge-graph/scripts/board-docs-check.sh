#!/usr/bin/env bash
# Docs check for the board change (Epic knowle-1x57bbe, EV-6): the new command and files are named, and no reader text says "PR".
set -euo pipefail
cd "$(dirname "$0")/.."
grep -q 'projects prune' docs/cli.md
grep -q 'project-missing' docs/key-files.md
grep -q 'projects-cli' docs/key-files.md
grep -q 'projects-prune-test' docs/key-files.md
grep -q 'projects-prune-test' docs/testing.md
grep -q 'Waiting for you' docs/cli.md
grep -q '#token=' docs/cli.md
grep -q '/api/answer' docs/cli.md
grep -q '/api/answer' .claude/rules/pr-flow.md
npx tsx scripts/change-flow-words-test.ts
