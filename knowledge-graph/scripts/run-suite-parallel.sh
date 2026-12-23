#!/usr/bin/env bash
# Run the test suite 4 files at a time: scripts/run-suite-parallel.sh [FILE...]
# Runs `npm run build` once (exit 2 when it fails; KG_SUITE_SKIP_BUILD=1 skips it), then every scripts/*-test.ts (or the files given) through a
# continuous 4-wide pool (a free slot takes the next file at once; no batches, no ordering, no per-file timeout).
# Prints `logs: <dir>`, then per file `PASS|FAIL <file> <seconds>s <passed>/<failed>` (`-` when the file prints no
# Results line). Each failed file is then re-run once, alone: `FLAKY <file>` when it passes, `REAL <file>` (followed by the last 80 lines of its re-run log, indented by 4 spaces) when it
# fails again. Ends with `WALL <seconds>s` (build and re-runs included). Exits 1 when any failure is real, or when
# KG_SUITE_MAX_WALL=<seconds> is set and the wall time reached it (`OVER <seconds>s >= <limit>s`), 0 otherwise.
# The re-runs go in the order the first runs finished (the order of failed.list), not the given order.
# A given file that got no PASS or FAIL line (the pool never started it) is reported `NOT RUN <name>` in the given order, before the
# re-runs, and the runner then exits 2, which wins over 1: an incomplete suite is not a verdict.
# KG_SUITE_SKIP=<list> (no file arguments only) leaves out the files of a skip list and prints `SKIP <file> <reason>` for each first;
# a line without a reason or naming a missing file exits 2 before anything runs (see scripts/ci-skip.txt).
# When no test file is left to run (the skip list names them all) it prints `no test files to run` and exits 2, before `logs:` and the build.
# Each test file runs with its own fresh folder as TMPDIR (`mktemp -d /tmp/kgs.XXXXXX`: short, a unix socket path must stay under 104 bytes on
# macOS) and KG_SUITE_FILE=<name> in its environment. When it ends the runner counts what it left: the entries of that folder (except tsx's own
# `tsx-<digits>`, `tsx-cache-<digits>` and `node-compile-cache`) and the processes whose environment holds `KG_SUITE_FILE=<name>` and this runner's own `KG_SUITE_RUN=<id>` (`ps axeww`, which prints the
# environment after the command on macOS and on Linux; macOS hides the environment of Apple's own binaries such as `sleep`, so only other programs, Node among them, are found). Any leftover prints `LEFTOVER <name> <n> folders, <m> processes: <first 4 names>`
# (a process is named `<pid>:<command>`), stops the processes (SIGTERM, SIGKILL after 2 s for any still alive), removes the folder, and the run exits 1.
# Works with bash 3.2 (no mapfile, no wait -n).
SEP='|'   # the name and the path are joined by a bar in one entry
lines=()      # "<name printed><SEP><absolute path>": an argument is relative to where the runner was started
for a in "$@"; do
  case "$a" in /*) lines+=("$a$SEP$a") ;; *) lines+=("$a$SEP$PWD/$a") ;; esac
done
cd "$(dirname "$0")/.." || exit 2
if [ "$#" -eq 0 ]; then
  # KG_SUITE_SKIP=<file>: a skip list, read only here (never with file arguments), relative to the package folder or absolute.
  # Every line is checked before any test runs: `scripts/<name>-test.ts <reason>`; blank lines and `#` lines are ignored.
  skipped=()
  if [ -n "$KG_SUITE_SKIP" ]; then
    [ -f "$KG_SUITE_SKIP" ] || { echo "skip list not found: $KG_SUITE_SKIP"; exit 2; }
    n=0
    while IFS= read -r line || [ -n "$line" ]; do
      n=$((n + 1))
      case "$line" in ''|'#'*) continue ;; esac
      read -r sf reason <<<"$line"
      [ -n "$reason" ] || { echo "skip list $KG_SUITE_SKIP line $n: no reason: $line"; exit 2; }
      [ -f "$sf" ] || { echo "skip list $KG_SUITE_SKIP line $n: file does not exist: $sf"; exit 2; }
      skipped+=("$sf $reason")
    done <"$KG_SUITE_SKIP"
    for e in "${skipped[@]}"; do echo "SKIP $e"; done
  fi
  for f in scripts/*-test.ts; do
    skip=0
    for e in "${skipped[@]}"; do [ "${e%% *}" = "$f" ] && skip=1; done
    [ "$skip" -eq 1 ] || lines+=("$f$SEP$PWD/$f")
  done
fi

# An empty list (every file skipped) is no verdict: without this check printf feeds xargs one empty item and the run ends 0 with zero tests.
[ "${#lines[@]}" -gt 0 ] || { echo "no test files to run"; exit 2; }

wall_start=$SECONDS
logs=$(mktemp -d "${TMPDIR:-/tmp}/kg-suite.XXXXXX")
echo "logs: $logs"
if [ -z "$KG_SUITE_SKIP_BUILD" ]; then
  npm run build >"$logs/build.log" 2>&1 || { echo "build failed: see $logs/build.log"; exit 2; }
fi

# exec_file <name> <path> <log>: one run of a test file in its own TMPDIR folder; its exit code is the file's. Afterwards it counts what the
# file left (folders in its TMPDIR, processes carrying its KG_SUITE_FILE), prints the LEFTOVER line, stops those processes and removes the folder.
exec_file() {
  local name="$1" path="$2" log="$3" tmp rc b e line pid cmd p i alive nf=0 np=0
  local names=() pids=()
  tmp=$(mktemp -d /tmp/kgs.XXXXXX) || return 1
  if KG_SUITE_FILE="$name" KG_SUITE_RUN="$RUN_ID" TMPDIR="$tmp" npx tsx "$path" >"$log" 2>&1; then rc=0; else rc=1; fi
  for e in "$tmp"/* "$tmp"/.[!.]*; do
    [ -e "$e" ] || continue
    b="${e##*/}"
    case "$b" in
      node-compile-cache) continue ;;
      tsx-cache-*) case "${b#tsx-cache-}" in ''|*[!0-9]*) ;; *) continue ;; esac ;;
      tsx-*) case "${b#tsx-}" in ''|*[!0-9]*) ;; *) continue ;; esac ;;
    esac
    names+=("$b"); nf=$((nf + 1))
  done
  # One snapshot of the process list. The common case (nothing left) is one bash pattern test on the whole text, no loop and no extra process:
  # every fork costs half a second when the machine is busy. Only when the marker is there are the lines read one by one.
  snap=$(ps axeww -o pid=,command= 2>/dev/null)
  case "$snap" in
    *" KG_SUITE_FILE=$name "*|*" KG_SUITE_FILE=$name"$'\n'*)
      while IFS= read -r line; do
        case "$line" in *" KG_SUITE_FILE=$name "*|*" KG_SUITE_FILE=$name") ;; *) continue ;; esac
        case "$line" in *" KG_SUITE_RUN=$RUN_ID "*|*" KG_SUITE_RUN=$RUN_ID") ;; *) continue ;; esac
        read -r pid cmd <<<"$line"
        cmd="${cmd%% *}"
        names+=("$pid:${cmd##*/}"); pids+=("$pid"); np=$((np + 1))
      done <<<"$snap" ;;
  esac
  if [ $((nf + np)) -gt 0 ]; then
    echo "LEFTOVER $name $nf folders, $np processes: ${names[*]:0:4}"
    echo "$name" >>"$LOGS/leftover.list"
    if [ "$np" -gt 0 ]; then
      kill -TERM "${pids[@]}" 2>/dev/null
      for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        alive=0; for p in "${pids[@]}"; do kill -0 "$p" 2>/dev/null && alive=1; done
        [ "$alive" -eq 0 ] && break
        sleep 0.1
      done
      if [ "$alive" -eq 1 ]; then
        kill -KILL "${pids[@]}" 2>/dev/null
        for i in 1 2 3 4 5 6 7 8 9 10; do
          alive=0; for p in "${pids[@]}"; do kill -0 "$p" 2>/dev/null && alive=1; done
          [ "$alive" -eq 0 ] && break
          sleep 0.1
        done
      fi
    fi
  fi
  rm -rf "$tmp"
  return "$rc"
}
export -f exec_file

# run_one "<name><SEP><path>": one file, one result line; a first-run failure is queued for the re-run
run_one() {
  local name="${1%%$SEP*}" path="${1#*$SEP}" log start rc counts
  log="$LOGS/$(basename "$name").log"
  start=$SECONDS
  if exec_file "$name" "$path" "$log"; then rc=0; else rc=1; fi
  counts=$(sed -n 's/.*Results: \([0-9]*\) passed, \([0-9]*\) failed.*/\1\/\2/p' "$log" | tail -1)
  [ -n "$counts" ] || counts="-"
  if [ "$rc" -eq 0 ]; then
    echo "PASS $name $((SECONDS - start))s $counts"
  else
    echo "FAIL $name $((SECONDS - start))s $counts"
    echo "$1" >>"$LOGS/failed.list"
  fi
  echo "$1" >>"$LOGS/ran.list"
  return 0
}
export -f run_one
export SEP
export LOGS="$logs"
export RUN_ID="${logs##*/}"   # the marker below also holds this id: a second runner (or suite) with a file of the same name on this machine never matches

# NUL-separated, one entry per call: no replace-mode 255-byte limit (BSD xargs -I) and a space stays inside its entry
: >"$logs/ran.list"
printf '%s\0' "${lines[@]}" | xargs -0 -n 1 -P 4 bash -c 'run_one "$1"' _

notrun=0
for entry in "${lines[@]}"; do
  grep -Fxq -- "$entry" "$logs/ran.list" || { echo "NOT RUN ${entry%%$SEP*}"; notrun=1; }
done

real=0
if [ -s "$logs/failed.list" ]; then
  while IFS= read -r entry; do
    name="${entry%%$SEP*}"; path="${entry#*$SEP}"
    if exec_file "$name" "$path" "$logs/$(basename "$name").rerun.log"; then echo "FLAKY $name"; else echo "REAL $name"; tail -n 80 "$logs/$(basename "$name").rerun.log" | sed 's/^/    /'; real=1; fi
  done <"$logs/failed.list"
fi
[ -s "$logs/leftover.list" ] && real=1
wall=$((SECONDS - wall_start))
echo "WALL ${wall}s"
if [ -n "$KG_SUITE_MAX_WALL" ] && [ "$wall" -ge "$KG_SUITE_MAX_WALL" ]; then echo "OVER ${wall}s >= ${KG_SUITE_MAX_WALL}s"; real=1; fi
[ "$notrun" -eq 1 ] && exit 2
exit "$real"
