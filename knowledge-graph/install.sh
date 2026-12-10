#!/bin/bash
# ╔══════════════════════════════════════════════════════════════╗
# ║  Knowledge-Graph MCP Server — Installer                     ║
# ║                                                              ║
# ║  Steps:                                                      ║
# ║    1. Check prerequisites (Node.js >= 18, npm, jq, rsync)    ║
# ║    2. Get source (local copy or git clone)                   ║
# ║    3. Install npm dependencies & build TypeScript            ║
# ║    4. Copy hook scripts to ~/.knowledge-graph/scripts/       ║
# ║    5. Copy skill definitions to ~/.knowledge-graph/skills/   ║
# ║    6. Create CLI symlinks (kg, knowledge-graph)              ║
# ║    7. Install Ollama (if missing) & pull bge-m3 model        ║
# ║    8. Register the Claude Code MCP server (user scope)       ║
# ║    Then: kg doctor when run inside a KG project              ║
# ╚══════════════════════════════════════════════════════════════╝
#
# Usage:
#   bash install.sh                          # Install from a local source folder (e.g. flutter_tools/knowledge-graph/install.sh)
#   curl -fsSL <raw-url>/install.sh | bash   # Install from remote (clones KG_REPO_URL)
#
# Environment:
#   KG_HOME                 Install directory (default: ~/.knowledge-graph); normalised (no trailing slash, symlinks resolved)
#   KG_REPO_URL             Repository the remote form clones (default: https://github.com/maxakak1998/flutter_tools.git)
#   KG_BIN_DIR              Folder for the kg / knowledge-graph links (default: /usr/local/bin if writable, else ~/.local/bin)
#   KG_INSTALL_SKIP_OLLAMA  1 = skip step 7 (Ollama install, start, model pull); used by scripts/install-test.ts

set -euo pipefail

# The whole script is one function called on its last line: `curl ... | bash` then reads every line before it runs
# any, so a command that reads stdin (npm, brew, claude) cannot swallow the rest of the script.
main() {

START_DIR="$PWD"
BUILD_DIR=""   # set when step 2 made a fresh copy in $KG_HOME/src.new; empty = build in place (the script runs from $KG_HOME/src)
KG_HOME="${KG_HOME:-$HOME/.knowledge-graph}"
REPO_URL="${KG_REPO_URL:-https://github.com/maxakak1998/flutter_tools.git}"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BOLD='\033[1m'
NC='\033[0m'

info()  { echo -e "${GREEN}==>${NC} ${BOLD}$1${NC}"; }
warn()  { echo -e "${YELLOW}WARNING:${NC} $1"; }
error() { echo -e "${RED}ERROR:${NC} $1"; exit 1; }

# ── Step 1: Check prerequisites ─────────────────────────────────
# Require Node.js >= 18 and npm (needed for building TypeScript)

info "Step 1/8: Checking prerequisites..."

command -v node &>/dev/null || error "Node.js not found. Install from https://nodejs.org (>= 18 required)"

NODE_MAJOR=$(node -e 'console.log(process.versions.node.split(".")[0])')
if [ "$NODE_MAJOR" -lt 18 ]; then
  error "Node.js >= 18 required (found v$(node -v))"
fi

command -v npm &>/dev/null || error "npm not found. Install Node.js from https://nodejs.org"

# rsync: the source is copied with it (an upgrade builds in a copy and swaps, so a missing rsync must not surface after the old install is gone).
command -v rsync &>/dev/null || error "rsync not found. Install it, then re-run this installer: brew install rsync (macOS) or sudo apt-get install rsync (Debian/Ubuntu)"

# jq: the generated KG hooks parse their input with it (team-readiness spec 7.2). Checked before anything is written.
if ! command -v jq &>/dev/null; then
  if [ "$(uname)" = "Darwin" ] && command -v brew &>/dev/null; then
    info "jq not found. Installing it with Homebrew..."
    brew install jq || error "Failed to install jq via Homebrew. Run: brew install jq"
    command -v jq &>/dev/null || error "jq is still not on PATH after brew install jq. Open a new shell and re-run this installer."
  else
    error "jq not found (the KG hooks need it). Install it, then re-run this installer: brew install jq (macOS) or sudo apt-get install jq (Debian/Ubuntu)"
  fi
fi

info "Installing knowledge-graph to $KG_HOME"
mkdir -p "$KG_HOME"
# One spelling of the folder (no trailing slash, no symlink): the daemon pkill pattern and the self-copy guard compare strings.
KG_HOME="$(cd "$KG_HOME" && pwd -P)"

# ── Step 2: Get source ──────────────────────────────────────────
# Local: rsync from the script's folder (excludes node_modules, dist)
# Remote: clone or pull KG_REPO_URL into $KG_HOME/repo, rsync its package folder to $KG_HOME/src

info "Step 2/8: Getting source..."

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd -P)"

if [ -f "$SCRIPT_DIR/package.json" ] && grep -q '"knowledge-graph-mcp"' "$SCRIPT_DIR/package.json" 2>/dev/null; then
  info "Installing from local source: $SCRIPT_DIR"
  if [ "$SCRIPT_DIR" != "$KG_HOME/src" ]; then
    rm -rf "$KG_HOME/src.new"
    mkdir -p "$KG_HOME/src.new"
    rsync -a --exclude='node_modules' --exclude='dist' --exclude='.mcp.json' "$SCRIPT_DIR/" "$KG_HOME/src.new/"
    BUILD_DIR="$KG_HOME/src.new"
  fi
else
  # Remote: clone (or update) KG_REPO_URL into $KG_HOME/repo, then copy its package folder to $KG_HOME/src, the same
  # place the local form uses, so every later step, the kg links and the MCP registration have one layout.
  # The package is the clone's root, or its knowledge-graph/ folder (the flutter_tools layout).
  info "Cloning from $REPO_URL"
  if [ -d "$KG_HOME/repo/.git" ]; then
    git -C "$KG_HOME/repo" remote set-url origin "$REPO_URL"
    git -C "$KG_HOME/repo" pull --ff-only
  else
    rm -rf "$KG_HOME/repo"
    git clone "$REPO_URL" "$KG_HOME/repo"
  fi
  PKG_SRC="$KG_HOME/repo"
  [ -f "$PKG_SRC/package.json" ] || PKG_SRC="$KG_HOME/repo/knowledge-graph"
  grep -q '"knowledge-graph-mcp"' "$PKG_SRC/package.json" 2>/dev/null || error "No knowledge-graph-mcp package in $REPO_URL (looked in its root and in knowledge-graph/)"
  rm -rf "$KG_HOME/src.new"
  mkdir -p "$KG_HOME/src.new"
  rsync -a --exclude='.git' --exclude='node_modules' --exclude='dist' --exclude='.mcp.json' "$PKG_SRC/" "$KG_HOME/src.new/"
  BUILD_DIR="$KG_HOME/src.new"
fi

# ── Step 3: Install dependencies & build ─────────────────────────
# npm install → TypeScript compile → copy dashboard HTML

info "Step 3/8: Installing dependencies & building..."

# A copy is built in $KG_HOME/src.new and swapped in only when the build succeeds: a failed upgrade (npm offline, tsc error)
# leaves the old install working.
if [ -n "$BUILD_DIR" ]; then
  (cd "$BUILD_DIR" && npm install && npm run build) || { rm -rf "$BUILD_DIR"; error "Build failed. The previous install in $KG_HOME/src (if any) was left untouched."; }
  rm -rf "$KG_HOME/src.old"
  [ ! -e "$KG_HOME/src" ] || mv "$KG_HOME/src" "$KG_HOME/src.old"
  mv "$BUILD_DIR" "$KG_HOME/src"
  rm -rf "$KG_HOME/src.old"
else
  (cd "$KG_HOME/src" && npm install && npm run build)
fi
cd "$KG_HOME/src"

chmod +x "$KG_HOME/src/dist/cli.js"

# ── Restart running daemons so they load the freshly-built dist ──
# A KG daemon loads its code into memory once at fork() and lives on
# (idle-timeout ~5 min, reset by every connected session). If a daemon
# was spawned BEFORE this build, it keeps serving the OLD code — new
# tools/methods report "Unknown method" until it dies. Every project's
# daemon is stale after a rebuild, so kill them ALL (not `kg stop`, which
# is single-project and must run from inside that project). Each live
# client proxy self-heals: it re-spawns a daemon from the new dist on its
# next RPC (client.ts callWithRevive). Safe no-op if none are running.
# Only daemons of THIS install (their command line holds $KG_HOME/src/dist/daemon.js), never another install's or a test's.
info "Restarting stale KG daemons (they cache code in memory)..."
pkill -f "$KG_HOME/src/dist/daemon.js" 2>/dev/null && info "Stopped running daemon(s) — they will respawn with new code." || info "No daemon was running."

# ── Step 4: Copy hook scripts ────────────────────────────────────
# setup-hooks.sh and remove-hooks.sh → ~/.knowledge-graph/scripts/
# These are run by `kg setup-hooks` in target projects

info "Step 4/8: Copying hook scripts..."

mkdir -p "$KG_HOME/scripts"
if [ -d "$KG_HOME/src/scripts" ]; then
  cp "$KG_HOME/src/scripts/setup-hooks.sh" "$KG_HOME/scripts/setup-hooks.sh"
  cp "$KG_HOME/src/scripts/remove-hooks.sh" "$KG_HOME/scripts/remove-hooks.sh"
  chmod +x "$KG_HOME/scripts/setup-hooks.sh" "$KG_HOME/scripts/remove-hooks.sh"
  info "Copied to $KG_HOME/scripts/"
fi

# ── Step 5: Copy skill definitions ──────────────────────────────
# skills/ (project source) → ~/.knowledge-graph/skills/ (runtime)
# Then `kg setup-skills` copies to target project's .claude/skills/

info "Step 5/8: Copying skill definitions..."

if [ -d "$KG_HOME/src/skills" ]; then
  rm -rf "$KG_HOME/skills"
  mkdir -p "$KG_HOME/skills"
  cp -r "$KG_HOME/src/skills/"* "$KG_HOME/skills/"
  info "Copied to $KG_HOME/skills/"
fi

# ── Step 6: Create CLI symlinks ──────────────────────────────────
# Symlink dist/cli.js → $KG_BIN_DIR, else /usr/local/bin (writable) or ~/.local/bin
# Creates both `knowledge-graph` and `kg` aliases

info "Step 6/8: Creating CLI symlinks..."

LINK_TARGET="$KG_HOME/src/dist/cli.js"

if [ -n "${KG_BIN_DIR:-}" ]; then
  BIN_DIR="$KG_BIN_DIR"
elif [ -w /usr/local/bin ]; then
  BIN_DIR=/usr/local/bin
else
  BIN_DIR="$HOME/.local/bin"
fi
mkdir -p "$BIN_DIR"
# Replace only our own links (a link to a dist/cli.js, this install's or an older one); a file or link that is
# somebody else's stays.
link_cli() {
  local dest="$BIN_DIR/$1"
  if [ -e "$dest" ] || [ -L "$dest" ]; then
    case "$(readlink "$dest" 2>/dev/null || true)" in
      */dist/cli.js) ;;
      *) warn "$dest exists and is not a kg link: left as is. Remove it to get the $1 command."; return 0 ;;
    esac
  fi
  ln -sf "$LINK_TARGET" "$dest"
  info "Symlinked $dest"
}
link_cli knowledge-graph
link_cli kg

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    warn "$BIN_DIR is not in your PATH. Add it:"
    echo "  export PATH=\"$BIN_DIR:\$PATH\""
    echo "  # Add to ~/.bashrc or ~/.zshrc to make permanent"
    ;;
esac

# ── Step 7: Install Ollama & pull embedding model ────────────────
# 7a. Install Ollama if not found (brew cask on macOS, curl on Linux)
# 7b. Start Ollama server if not running (wait up to 15s)
# 7c. Pull bge-m3 embedding model (1024 dimensions, used for vector search)

if [ "${KG_INSTALL_SKIP_OLLAMA:-}" = "1" ]; then
  info "Step 7/8: Skipping Ollama (KG_INSTALL_SKIP_OLLAMA=1)"
else
  info "Step 7/8: Setting up Ollama & bge-m3 model..."

  # 7a. Install Ollama
  if ! command -v ollama &>/dev/null; then
    info "Ollama not found. Installing..."
    if [ "$(uname)" = "Darwin" ]; then
      if command -v brew &>/dev/null; then
        brew install --cask ollama || error "Failed to install Ollama via Homebrew"
      else
        curl -fsSL https://ollama.com/install.sh | sh || error "Failed to install Ollama"
      fi
    else
      curl -fsSL https://ollama.com/install.sh | sh || error "Failed to install Ollama"
    fi
    info "Ollama installed"
  else
    info "Ollama found: $(ollama --version 2>/dev/null || echo 'unknown version')"
  fi

  # 7b. Start Ollama server if not running
  if ! curl -sf http://localhost:11434/api/tags &>/dev/null; then
    info "Starting Ollama server..."
    if [ "$(uname)" = "Darwin" ]; then
      open -a Ollama 2>/dev/null || ollama serve &>/dev/null &
    else
      ollama serve &>/dev/null &
    fi
    for i in $(seq 1 15); do
      curl -sf http://localhost:11434/api/tags &>/dev/null && break
      sleep 1
    done
    curl -sf http://localhost:11434/api/tags &>/dev/null || warn "Ollama not responding after 15s. Run 'ollama serve' manually."
  else
    info "Ollama server already running"
  fi

  # 7c. Pull bge-m3 embedding model
  info "Pulling bge-m3 model..."
  ollama pull bge-m3 || warn "Failed to pull bge-m3. Run 'ollama pull bge-m3' manually."
fi

# ── Step 8: Configure Claude Code MCP server ─────────────────────
# Writes knowledge.json; registers the server at user scope when claude is on PATH and none is registered
# (team-readiness spec 7.2 item 3: it then starts in every repository; kg serve answers with no tools where no KG is).

info "Step 8/8: Configuring Claude Code MCP server..."

node "$KG_HOME/src/dist/cli.js" setup || warn "Auto-setup failed. Run 'knowledge-graph setup' manually."

MCP_ADD="claude mcp add --scope user knowledge-graph -- node $(printf '%q' "$KG_HOME/src/dist/cli.js") serve"
if command -v claude &>/dev/null; then
  # Both claude calls run from an empty temp folder: claude also reads a project-scope .mcp.json in its cwd, which would
  # make `mcp get` report a server this machine never registered.
  NEUTRAL_DIR="$(mktemp -d)"
  if (cd "$NEUTRAL_DIR" && claude mcp get knowledge-graph </dev/null &>/dev/null); then
    info "MCP server knowledge-graph is already registered in Claude Code (left as is)"
  elif (cd "$NEUTRAL_DIR" && claude mcp add --scope user knowledge-graph -- node "$KG_HOME/src/dist/cli.js" serve </dev/null); then
    info "Registered the MCP server at user scope: $MCP_ADD"
  else
    warn "Could not register the MCP server. Run: $MCP_ADD"
  fi
  rm -rf "$NEUTRAL_DIR"
else
  warn "claude not found on PATH. After installing Claude Code, run: $MCP_ADD"
fi

# ── Done ─────────────────────────────────────────────────────────

echo ""
echo -e "${GREEN}${BOLD}Installation complete!${NC}"
echo ""
echo "  Next steps:"
echo "    - A project whose KG is committed (.knowledge-graph/ and .claude/): start claude in its root. Nothing else to run."
echo "    - To add a KG to a project: cd into its root, run kg init, then commit .claude/ and .knowledge-graph/"
echo "    - Restart Claude Code to pick up the MCP server"
echo ""

# Spec 7.2 item 4: started inside a KG project (the walk-up rule of kg itself, discoverProject), end with its doctor
# page. doctor exits 1 when a check fails (Ollama stopped, say); the page is the point, so that never fails the install.
if (cd "$START_DIR" && node --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const m = await import(pathToFileURL(process.argv[1]).href); process.exit(m.discoverProject(process.env.CLAUDE_PROJECT_DIR || process.cwd()) ? 0 : 1);' "$KG_HOME/src/dist/project.js") 2>/dev/null; then
  info "Checking the KG project you started in (kg doctor)..."
  (cd "$START_DIR" && node "$KG_HOME/src/dist/cli.js" doctor) || true
fi

}

main "$@"
