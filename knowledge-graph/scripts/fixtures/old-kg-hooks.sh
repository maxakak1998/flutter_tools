#!/bin/bash
# What a person with an older kg meets in a project that a newer kg set up: installs the kg of COMMIT in a scratch home, makes a
# project with the kg of this folder (its dist/), then calls each hook registered in the project once with the older kg.
# The hooks run twice: in the project and in a linked worktree of it.
# Usage: old-kg-hooks.sh <commit>     Exit code: 0 when every hook ended with 0, else 1. Needs dist/ (npm run build), jq and the npm cache.
set -u
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
COMMIT=$(git -C "$HERE" rev-parse --verify "$1^{commit}") || exit 2
CACHE=$(npm config get cache)
S=$(mktemp -d "${TMPDIR:-/tmp}/kg-old-hooks.XXXXXX"); S=$(cd "$S" && pwd -P)
# only the scratch project's daemon can outlive the run; `kg stop` there ends the one its pid file names
trap '(cd "$S/work" 2>/dev/null && node "$HERE/dist/cli.js" stop >/dev/null 2>&1); rm -rf "$S"' EXIT
for v in $(env | grep -oE '^(KG_|CLAUDE)[A-Z_]*'); do unset "$v"; done
mkdir -p "$S/home/bin" "$S/stub" "$S/work"
printf '#!/bin/bash\nexit 0\n' > "$S/stub/claude"; chmod +x "$S/stub/claude"
git clone -q --bare "$(git -C "$HERE" rev-parse --path-format=absolute --git-common-dir)" "$S/kg.git" || exit 2
git -C "$S/kg.git" update-ref refs/heads/old-kg "$COMMIT" || exit 2
git -C "$S/kg.git" show "old-kg:knowledge-graph/install.sh" > "$S/install.sh" || exit 2
export HOME="$S/home" PATH="$S/stub:$S/home/bin:$PATH" CLAUDE_CODE_SESSION_ID=33333333-2222-4333-8444-555555555555
(cd "$HOME" && npm_config_cache="$CACHE" KG_BIN_DIR="$HOME/bin" KG_INSTALL_SKIP_OLLAMA=1 KG_REPO_URL="$S/kg.git" KG_REF=old-kg bash < "$S/install.sh") > "$S/install.log" 2>&1 \
  || { tail -20 "$S/install.log"; exit 2; }
cd "$S/work"; git init -q; node "$HERE/dist/cli.js" init > "$S/init.log" 2>&1 || { tail -20 "$S/init.log"; exit 2; }
node "$HERE/dist/cli.js" stop > /dev/null 2>&1
echo "project format $(jq .kg_format .knowledge-graph/config.json), kg format $(sed -nE 's/^export const KG_FORMAT = ([0-9]+);$/\1/p' "$HOME/.knowledge-graph/src/dist/version.js") (${COMMIT:0:8})"
# the hooks that the project in the current folder registers, each once
call_hooks() {
  export CLAUDE_PROJECT_DIR="$PWD"
  N=0; BAD=0
  while IFS=$'\t' read -r EVENT MATCHER COMMAND; do
    case "$MATCHER" in
      Bash) TOOL=Bash; INPUT='{"command":"ls"}' ;;
      'Edit|Write') TOOL=Edit; INPUT='{"file_path":"a.ts","old_string":"a","new_string":"b"}' ;;
      mcp__*) TOOL=mcp__knowledge-graph__issue_list; INPUT='{}' ;;
      ExitPlanMode) TOOL=ExitPlanMode; INPUT='{}' ;;
      *) TOOL=Agent; INPUT='{}' ;;
    esac
    OUT=$(printf '{"session_id":"%s","hook_event_name":"%s","source":"startup","cwd":"%s","tool_name":"%s","tool_input":%s,"tool_response":{},"prompt":"hello","tool_use_id":"t1"}' \
      "$CLAUDE_CODE_SESSION_ID" "$EVENT" "$PWD" "$TOOL" "$INPUT" | bash -c "$COMMAND" 2> "$S/err"); RC=$?
    N=$((N + 1)); [ $RC -eq 0 ] || BAD=$((BAD + 1))
    echo "exit $RC  $EVENT [${MATCHER:0:40}] ${COMMAND##*/hooks/}"
    [ -z "$OUT" ] || echo "    out: $(printf '%s' "$OUT" | tr '\n' ' ' | cut -c1-420)"
    if grep -qv 'Discovered project' "$S/err"; then echo "    err: $(grep -v 'Discovered project' "$S/err" | tr '\n' ' ' | cut -c1-200)"; fi
  done < <(jq -r '.hooks | to_entries[] | .key as $e | .value[] | (if (.matcher // "") == "" then "-" else .matcher end) as $m | .hooks[] | [$e, $m, .command] | @tsv' .claude/settings.json)
  echo "$N hooks called, $BAD ended with an error"
  [ "$BAD" -eq 0 ]
}
FAIL=0
call_hooks || FAIL=1
# the same project in a linked worktree, which takes the hooks and the config of a commit
git add -A && git -c user.email=t@t -c user.name=t commit -qm project && git worktree add -q "$S/tree" || exit 2
echo "in a linked worktree:"
cd "$S/tree" || exit 2
call_hooks || FAIL=1
exit $FAIL
