#!/usr/bin/env bash
# Test-only helper (test-load R-13): start a long command so it outlives the caller's shell.
#   bash scripts/fixtures/detached.sh LOG -- COMMAND...
# COMMAND runs in a new session (perl POSIX::setsid), stdout and stderr to LOG. It prints `detached: pid <pid>; log <LOG>` and returns at once,
# so a tool that kills the caller's process group (a Bash tool call timing out on macOS, where there is no `setsid` command) does not end the run.
# Exit 2 with a usage line when LOG, `--` or the command is missing, or when perl is not there.
usage() { echo "usage: detached.sh LOG -- COMMAND..." >&2; exit 2; }
[ "$#" -ge 3 ] || usage
log=$1
[ "$2" = "--" ] || usage
shift 2
command -v perl >/dev/null 2>&1 || { echo "detached.sh: perl not found" >&2; exit 2; }
perl -MPOSIX -e 'POSIX::setsid() != -1 or die "setsid: $!"; open(STDIN, "<", "/dev/null"); open(STDOUT, ">", shift @ARGV) or die "log: $!"; open(STDERR, ">&STDOUT"); exec @ARGV or die "exec: $!"' "$log" "$@" &
echo "detached: pid $!; log $log"
