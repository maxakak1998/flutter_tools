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
grep -q 'part of' docs/cli.md
grep -q 'Not active' docs/cli.md
grep -q 'code_changed' docs/cli.md
grep -q 'parents' docs/key-files.md
grep -q 'last_work' docs/key-files.md
grep -q 'code_changed' docs/key-files.md
grep -q 'refs/remotes' docs/architecture.md
grep -q 'code_changed' docs/testing.md
grep -q '/api/answer' docs/cli.md
grep -q '/api/answer' .claude/rules/pr-flow.md
grep -q 'board.json' docs/cli.md
grep -q 'board.json' docs/key-files.md
grep -q 'board.json' docs/architecture.md
grep -q 'has stopped' docs/cli.md
grep -q 'not on this board' docs/cli.md
grep -q '/view' docs/cli.md
grep -q 'view.ts' docs/key-files.md
grep -q 'markdown.ts' docs/key-files.md
grep -q 'board-view-test' docs/testing.md
grep -q 'board-markdown-test' docs/testing.md
# the approval panel's Files list (bead knowle-e55s9ob)
grep -q 'approval panel shows that bead.s `Files` list' docs/cli.md
grep -q "also opens the set's account file" docs/cli.md
grep -q 'the bead.s `files` and `notes`' docs/key-files.md
# owner approval status and media (packet board-approval-media)
grep -q '/api/media' docs/cli.md
grep -q '/media?folder=' docs/cli.md
grep -q 'waits for your approval' docs/cli.md
grep -q 'media.ts' docs/key-files.md
grep -q 'media.ts' docs/architect/M11-board/module.yaml
# the day groups and the time of a move (packet board-day-groups)
grep -q 'No date' docs/cli.md
grep -q 'time not recorded' docs/cli.md
grep -q 'closed-at:' docs/tools.md
grep -q 'moved' docs/key-files.md
grep -q -- '--parents --timestamp' docs/architecture.md
npx tsx scripts/change-flow-words-test.ts
