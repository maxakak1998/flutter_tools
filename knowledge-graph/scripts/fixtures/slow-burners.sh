#!/bin/bash
# Runs scripts/suite-load-run-test.ts on a copy of a kg folder in which each busy process (burner) of the load helper takes
# SECONDS seconds to end after its stop signal, as it can on a crowded computer. With "never" the burners of the one helper that ends by
# itself (case c) go on until this script ends, and the others behave as today. The copy starts 2 burners for each helper instead of 12.
# Usage: slow-burners.sh <knowledge-graph folder> <SECONDS|never>     Exit code: the one of the test; 2 when a place to change is not found once.
set -eu
SRC=$(cd "$1" && pwd); LATE=$2
D=$(mktemp -d "${TMPDIR:-/tmp}/kg-slow-burners.XXXXXX"); trap 'rm -rf "$D"' EXIT
cp -R "$SRC/scripts" "$SRC/src" "$SRC/package.json" "$SRC/tsconfig.json" "$D/"
ln -s "$SRC/node_modules" "$D/node_modules"; ln -s "$SRC/dist" "$D/dist"
python3 -I - "$D/scripts" "$LATE" "$$" <<'PY' || exit 2
import sys
folder, late, script = sys.argv[1:]
if late == "never":
    start = '( case "$KG_SUITE_LOAD_WAIT_FILE" in *c-own*) trap "" TERM; helper=%d ;; esac; while kill -0 "$helper"' % int(script)
else:
    start = "( trap 'sleep %d; exit' TERM; while kill -0 \"$helper\"" % int(late)
def change(path, pairs):
    text = open(path).read()
    for old, new in pairs:
        assert text.count(old) == 1, "not there once: " + old
        text = text.replace(old, new)
    open(path, "w").write(text)
change(folder + "/fixtures/suite-load-run.sh", [("seq 12", "seq 2"), ('( while kill -0 "$helper"', start)])
change(folder + "/suite-load-run-test.ts", [("const BURNERS = 12;", "const BURNERS = 2;")])
PY
cd "$D"
echo "burners end after their stop signal: $LATE"
set +e
node_modules/.bin/tsx scripts/suite-load-run-test.ts
exit $?
