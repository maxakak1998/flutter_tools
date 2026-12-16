#!/usr/bin/env bash
# Test-only helper (timed-tests-2 R-1): run a command as if the machine were slow. Nothing under src/ or dist/ loads it.
#   bash scripts/fixtures/slow-machine.sh [--git-delay SECONDS] [--start-delay MS --start-match TEXT] [--runner-delay MS] -- COMMAND...
# --git-delay    every `git` the command starts first sleeps SECONDS (a wrapper first on PATH that execs the real git).
# --start-delay  the first Node process whose command line holds TEXT waits MS before any code loads (slow-start.cjs,
#                loaded through NODE_OPTIONS; every Node child inherits it, the once-only state is a marker file).
# --runner-delay exports KG_TEST_RUNNER_DELAY_MS=MS (read by the fake runner of pr-sealed-validate-test).
# stderr: `slow-machine: tmp <path>`, one line per slowness in option order, and after the command a closing line for a
# start delay (`slow-machine: delayed: <command line>`, or `slow-machine: no process matched "TEXT"` and exit 3).
# Exit code: the command's, except 3 when a start delay hit nothing, 2 for a usage error. The temp folder is removed at the end.
usage() { echo "usage: slow-machine.sh [--git-delay SECONDS] [--start-delay MS --start-match TEXT] [--runner-delay MS] -- COMMAND..." >&2; exit 2; }

here=$(cd "$(dirname "$0")" && pwd)
git_delay= start_ms= start_match= runner_ms= order=
while [ "$#" -gt 0 ]; do
  case "$1" in
    --git-delay)    [ "$#" -ge 2 ] || usage; git_delay=$2; order="$order git"; shift 2 ;;
    --start-delay)  [ "$#" -ge 2 ] || usage; start_ms=$2; order="$order start"; shift 2 ;;
    --start-match)  [ "$#" -ge 2 ] || usage; start_match=$2; shift 2 ;;
    --runner-delay) [ "$#" -ge 2 ] || usage; runner_ms=$2; order="$order runner"; shift 2 ;;
    --) shift; break ;;
    *) usage ;;
  esac
done
[ "$#" -gt 0 ] || usage
if [ -n "$start_ms" ] && [ -z "$start_match" ]; then usage; fi
if [ -z "$start_ms" ] && [ -n "$start_match" ]; then usage; fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/slow-machine.XXXXXX") || exit 2
cleanup() { rm -rf "$tmp"; }
trap cleanup EXIT
trap 'exit 143' INT TERM
echo "slow-machine: tmp $tmp" >&2

for what in $order; do
  case "$what" in
    git)
      real_git=$(command -v git) || { echo "slow-machine: no git on PATH" >&2; exit 2; }
      printf '#!/bin/sh\nsleep %s\nexec "%s" "$@"\n' "$git_delay" "$real_git" > "$tmp/git"
      chmod 755 "$tmp/git"
      export PATH="$tmp:$PATH"
      echo "slow-machine: git +$git_delay s" >&2 ;;
    start)
      : > "$tmp/start.marker"
      export KG_SLOW_START_MS=$start_ms KG_SLOW_START_MATCH=$start_match KG_SLOW_START_MARKER="$tmp/start.marker"
      export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$here/slow-start.cjs\""
      echo "slow-machine: start +$start_ms ms for \"$start_match\"" >&2 ;;
    runner)
      export KG_TEST_RUNNER_DELAY_MS=$runner_ms
      echo "slow-machine: runner +$runner_ms ms" >&2 ;;
  esac
done

"$@"
code=$?
if [ -n "$start_ms" ]; then
  if [ -f "$tmp/start.marker.hit" ]; then
    echo "slow-machine: delayed: $(cat "$tmp/start.marker.hit")" >&2
  else
    echo "slow-machine: no process matched \"$start_match\"" >&2
    exit 3
  fi
fi
exit "$code"
