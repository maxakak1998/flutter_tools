#!/bin/bash
# Runs scripts/sync-daemon-test.ts of a built kg folder on a copy whose daemon takes MS milliseconds longer before it
# clears sync/.status.json after an export, or does not clear it ("never": it still writes the file when it refuses to save),
# or does not write the task again after the refusal is lifted ("unsaved": the file keeps its old priority).
# Usage: slow-status.sh <knowledge-graph folder> <MS|never|unsaved>     Exit code: the one of the test.
set -eu
SRC=$(cd "$1" && pwd); MODE=$2
D=$(mktemp -d "${TMPDIR:-/tmp}/kg-slow-status.XXXXXX"); trap 'rm -rf "$D"' EXIT
cp -R "$SRC/dist" "$SRC/scripts" "$SRC/src" "$SRC/assets" "$SRC/package.json" "$SRC/tsconfig.json" "$D/"
ln -s "$SRC/node_modules" "$D/node_modules"
python3 -I - "$D/dist/sync/auto-export.js" "$MODE" <<'PY' || exit 2
import sys
path, mode = sys.argv[1:]
text = open(path).read()
step = "refreshStatus(syncDir, { gitConflictAdd: markers"
assert text.count(step) == 1, "the step is not there once"
loop = "const out = await exportChunkToFile(chunk, syncDir, { base, stamps });"
assert text.count(loop) == 1, "the write is not there once"
if mode == "unsaved":
    text = text.replace(loop, "const out = chunk.issue_priority === 'p3' ? 'unchanged' : await exportChunkToFile(chunk, syncDir, { base, stamps });")
else:
    text = text.replace(step, "if (false) " + step if mode == "never" else "await new Promise(r => setTimeout(r, %d)); %s" % (int(mode), step))
open(path, "w").write(text)
PY
cd "$D"
echo "status step: $MODE"
set +e
node_modules/.bin/tsx scripts/sync-daemon-test.ts 2>&1 | grep -v "^\[knowledge-graph\]"
rc=${PIPESTATUS[0]}
exit $rc
