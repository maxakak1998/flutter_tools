#!/bin/bash
# Release channel: move env/dev or env/live forward, by fast-forward only.
#
#   bash scripts/release.sh dev  [<commit>] [--dry-run]   env/dev  -> origin/main (or <commit>, which must be in origin/main)
#   bash scripts/release.sh live [<commit>] [--dry-run]   env/live -> origin/env/dev (or <commit>, which must be in origin/env/dev),
#                                                         plus a new annotated tag live-<UTC YYYY.MM.DD>-r<N>
#   bash scripts/release.sh dev|live [<commit>] --ask     ask the owner (kg change ask release), release nothing
#
# Run it from a clone of the repository. Remote: origin, or KG_RELEASE_REMOTE. Nothing is pushed unless every check
# passes; the branch and the tag go in one `git push --atomic`, so both land or neither. Never forces a push.
# Who decides a release, dev or live, is the setting pr.approvals.release of the KG project (env KG_RELEASE_PROJECT names the
# project, default this package): with "owner" every release, dry runs included, needs an approved request for
# <env>:<full commit id> (kg change ask release; --ask makes it); with "agent" none is needed.

set -euo pipefail

die() { echo "release: $*" >&2; exit 1; }

ENV_NAME=""; TARGET_ARG=""; DRY=0; ASK=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --ask) ASK=1 ;;
    dev|live) if [ -z "$ENV_NAME" ]; then ENV_NAME="$a"; else TARGET_ARG="$a"; fi ;;
    -*) die "unknown option $a (usage: release.sh dev|live [<commit>] [--dry-run|--ask])" ;;
    *) [ -z "$TARGET_ARG" ] || die "too many arguments (usage: release.sh dev|live [<commit>] [--dry-run|--ask])"; TARGET_ARG="$a" ;;
  esac
done
[ -n "$ENV_NAME" ] || die "usage: release.sh dev|live [<commit>] [--dry-run|--ask]"
git rev-parse --git-dir >/dev/null 2>&1 || die "not inside a git repository"

REMOTE="${KG_RELEASE_REMOTE:-origin}"
git remote get-url "$REMOTE" >/dev/null 2>&1 || die "remote $REMOTE not found"

git fetch --quiet --prune "$REMOTE" "+refs/heads/*:refs/remotes/$REMOTE/*" || die "could not fetch $REMOTE"

if [ "$ENV_NAME" = dev ]; then SOURCE_BRANCH=main; else SOURCE_BRANCH=env/dev; fi
SOURCE_REF="refs/remotes/$REMOTE/$SOURCE_BRANCH"
git rev-parse --verify -q "$SOURCE_REF^{commit}" >/dev/null || die "$REMOTE/$SOURCE_BRANCH does not exist: nothing to release from"
SOURCE_TIP="$(git rev-parse "$SOURCE_REF^{commit}")"

if [ -n "$TARGET_ARG" ]; then
  TARGET="$(git rev-parse --verify -q "$TARGET_ARG^{commit}")" || die "commit $TARGET_ARG not found (fetched from $REMOTE)"
else
  TARGET="$SOURCE_TIP"
fi
short() { git rev-parse --short "$1"; }

git merge-base --is-ancestor "$TARGET" "$SOURCE_TIP" || die "$(short "$TARGET") is not contained in $REMOTE/$SOURCE_BRANCH: env/$ENV_NAME only takes what is already in $SOURCE_BRANCH. Nothing pushed."

POINTER_REF="refs/remotes/$REMOTE/env/$ENV_NAME"
if CURRENT="$(git rev-parse --verify -q "$POINTER_REF^{commit}")"; then
  if [ "$CURRENT" = "$TARGET" ]; then echo "env/$ENV_NAME already at $(short "$TARGET")"; exit 0; fi
  git merge-base --is-ancestor "$CURRENT" "$TARGET" || die "env/$ENV_NAME is at $(short "$CURRENT"), which is not contained in $(short "$TARGET"): that is not a fast-forward (a move backwards or sideways). Nothing pushed."
  FROM="$(short "$CURRENT")"
else
  FROM="(new branch)"
fi

# Owner approval (board-approvals): the KG decides who approves a release here; "agent" passes at once.
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUBJECT="$ENV_NAME:$TARGET"
[ -f "$PKG/dist/cli.js" ] || die "build the KG first (npm run build in $PKG)"
kgc() {
  (cd "${KG_RELEASE_PROJECT:-$PKG}" && env -u CLAUDE_PROJECT_DIR node "$PKG/dist/cli.js" change "$@")
}
if [ "$ASK" = 1 ]; then
  VIEW="$(mktemp)"
  if [ "$FROM" = "(new branch)" ]; then git log --oneline -n 200 "$TARGET" > "$VIEW"; else git log --oneline "$CURRENT..$TARGET" | head -n 200 > "$VIEW"; fi
  kgc ask release --subject "$SUBJECT" --view-file "$VIEW" || { rm -f "$VIEW"; die "could not ask the owner (see above)"; }
  rm -f "$VIEW"
  exit 0
fi
APPROVAL_STATUS=0
APPROVAL_OUT="$(kgc approved release --subject "$SUBJECT" 2>&1)" || APPROVAL_STATUS=$?
if [ "$APPROVAL_STATUS" = 1 ]; then
  die "the owner approves releases here; no approved request for $ENV_NAME $(short "$TARGET") | fix: bash scripts/release.sh $ENV_NAME ${TARGET_ARG:+$TARGET_ARG }--ask, then kg change wait <id>
$APPROVAL_OUT"
elif [ "$APPROVAL_STATUS" != 0 ]; then
  die "could not check the owner's approval: $APPROVAL_OUT"
fi

PUSH=(git push --atomic "$REMOTE" "$TARGET:refs/heads/env/$ENV_NAME")
TAG=""
if [ "$ENV_NAME" = live ]; then
  DAY="$(date -u +%Y.%m.%d)"
  # N = 1 + the highest r<N> of today on the remote (what is there is what must not be reused).
  LAST="$(git ls-remote --tags "$REMOTE" "refs/tags/live-$DAY-r*" | sed -e 's|.*refs/tags/live-[0-9.]*-r||' -e 's|\^{}$||' | grep -E '^[0-9]+$' | sort -n | tail -1 || true)"
  TAG="live-$DAY-r$(( ${LAST:-0} + 1 ))"
  git rev-parse --verify -q "refs/tags/$TAG" >/dev/null && die "tag $TAG already exists in this clone: delete the stale local tag. Nothing pushed."
  PUSH+=("refs/tags/$TAG")
fi

echo "env/$ENV_NAME: $FROM -> $(short "$TARGET")${TAG:+ (tag $TAG)}"
if [ "$DRY" = 1 ]; then
  [ -z "$TAG" ] || echo "would tag: git tag -a $TAG $(short "$TARGET")"
  echo "would push: ${PUSH[*]}"
  echo "dry run: nothing changed"
  exit 0
fi

[ -z "$TAG" ] || git tag -a "$TAG" "$TARGET" -m "live release $TAG ($(short "$TARGET"))"
if ! "${PUSH[@]}"; then
  [ -z "$TAG" ] || git tag -d "$TAG" >/dev/null
  die "push refused; env/$ENV_NAME was not moved"
fi
echo "released env/$ENV_NAME at $(short "$TARGET")${TAG:+ as $TAG}"
