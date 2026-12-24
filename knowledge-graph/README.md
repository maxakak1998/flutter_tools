# Knowledge Graph MCP Server

A semantic knowledge base for Claude Code, powered by vector embeddings and graph relationships. Replaces brute-force loading of markdown files with on-demand retrieval that returns only the knowledge Claude actually needs.

## Install

One command per machine. In a project whose KG is committed (its `.knowledge-graph/` config and the `.claude/`
hooks, skills and protocol rule), nothing else is needed: they come with `git clone`.

```bash
git clone --recurse-submodules <project>       # or, in an existing clone: git submodule update --init
bash flutter_tools/knowledge-graph/install.sh  # in a project that carries the KG as a submodule
# or, anywhere:
curl -fsSL https://raw.githubusercontent.com/maxakak1998/flutter_tools/refs/heads/env/live/knowledge-graph/install.sh | bash
claude                                         # started in the project root
```

New to the KG? Start with the [quick start](docs/QUICKSTART.md): install, first change, trouble.

The installer:

1. Checks Node.js >= 18, npm, `rsync` and `jq` (the KG hooks need `jq`; on macOS with Homebrew it installs it, otherwise it
   stops and names the command to run; a missing `rsync` stops it the same way).
2. Remote form: fetches every branch and tag of the repository and installs the commit of `KG_REF` (default `env/live`, the
   tested release; resolved as a branch, then a tag, then a commit id; a ref that does not exist stops the installer
   before anything is changed). The local form ignores `KG_REF`. Copies the source (without the package's `.mcp.json`) to `~/.knowledge-graph/src.new/` (the curl form clones into
   `~/.knowledge-graph/repo/` first, following a changed `KG_REPO_URL`), runs `npm install` and the build there, and only
   when the build succeeds swaps it in as `~/.knowledge-graph/src/` (a failed upgrade leaves the old install). It restarts this install's running KG daemons.
3. Links `kg` and `knowledge-graph` into `/usr/local/bin`, or `~/.local/bin` when that is not writable (a file or link
   there that is not a `dist/cli.js` link is kept, with a warning).
4. Installs Ollama when missing (Homebrew, or the official script), starts it and pulls `bge-m3`.
5. Writes `~/.knowledge-graph/knowledge.json` and registers the MCP server in Claude Code at user scope
   (`claude mcp add --scope user knowledge-graph -- node ~/.knowledge-graph/src/dist/cli.js serve`), unless a server
   named `knowledge-graph` is already registered; without `claude` on `PATH` it prints that command.
6. Started inside a KG project, it ends with that project's `kg doctor` page.

**Update:** run the same command again. `kg doctor` says which ref and commit is installed (`Installed from:`) and warns
when the branch it follows has moved on.

## Releases

- `env/dev` is the owner's build (the tip of `main` after a merge); `env/live` is what teammates install. Both are
  branches that only move forward, and every live release also gets an annotated tag `live-<YYYY.MM.DD>-r<N>`.
- Release: `bash scripts/release.sh dev` moves `env/dev` to `origin/main`; `bash scripts/release.sh live` moves `env/live`
  to `origin/env/dev` and tags it. Make a live release only on the owner's word. Both take an optional commit and
  `--dry-run`; nothing is pushed when a move would not be a fast-forward.
- Install another build: give `bash` the variable `KG_REF` (`env/dev`, a tag or a commit id):
  `curl -fsSL <the install URL above> | KG_REF=env/dev bash`. `KG_REF=env/dev curl ... | bash` does not work: the
  variable would reach `curl`, not the installer.

**First session in a clone:** the KG imports the project's whole sync folder once (one embedding per chunk, so it
needs Ollama); KG calls made meanwhile wait for it.

**Without Ollama** (it failed to install, or is stopped): lists, keyword search, beads and session state work;
storing new or changed text fails with `ollama_failed` until Ollama answers; pulled text changes wait and are listed
by `kg sync status`.

| Variable | Meaning |
|----------|---------|
| `KG_HOME` | Install folder (default `~/.knowledge-graph`) |
| `KG_REPO_URL` | Repository the curl form clones (default `https://github.com/maxakak1998/flutter_tools.git`) |
| `KG_BIN_DIR` | Folder for the `kg` links (default `/usr/local/bin` when writable, else `~/.local/bin`) |

### Add a KG to a project (once, by the project's owner)

```bash
cd /path/to/project/root
kg init     # creates .knowledge-graph/ and installs the protocol rule, the skills and the hooks under .claude/
git add .claude .knowledge-graph && git commit -m "chore: add the knowledge graph"
```

After a KG update, `kg init` re-run in the project root refreshes the rule, skills and hooks; commit what it changed.
Teammates only run the install command.

### Remove

`kg uninstall` removes the `kg` / `knowledge-graph` links, the installed source (`~/.knowledge-graph/src/`) and
`~/.knowledge-graph/` with its config and database (`--keep-data` keeps the database and removes only the config); remove
the MCP registration with `claude mcp remove --scope user knowledge-graph`.

## CLI Usage

```bash
knowledge-graph                    # Show help text
knowledge-graph serve              # Start MCP server (auto-detects project)
knowledge-graph stop               # Stop the running daemon for the current project
knowledge-graph init [--force] [--overwrite] # Create .knowledge-graph/ here, or catch the project's rule, skills and hooks up
knowledge-graph serve-standalone   # Start daemon + dashboard (no MCP, standalone mode)
knowledge-graph setup              # Write config + print the claude mcp add command
knowledge-graph doctor             # Check dependencies (Ollama, DB, Node, daemon)
knowledge-graph reset-db           # Delete the database (all chunks, edges, embeddings)
knowledge-graph uninstall          # Remove installed files and config (see Remove)

# Options
knowledge-graph --db-path ~/my-data/kg              # Custom DB location
knowledge-graph --ollama-url http://host:11434       # Custom Ollama endpoint
knowledge-graph --ollama-model nomic-embed-text      # Custom embedding model
knowledge-graph --keep-data                          # Keep database on uninstall
knowledge-graph --help                               # Show help
knowledge-graph --version                            # Show version
```

## The Problem

The project has ~78 skill/rule markdown files totaling ~46K tokens. Loading all of them into every Claude session wastes context window space, increases latency, and dilutes focus. Most sessions only need 2-3 of those files.

## The Solution

An MCP server that:
1. **Stores** knowledge chunks with semantic embeddings (via Ollama/bge-m3)
2. **Links** chunks to each other in a graph database (KuzuDB)
3. **Retrieves** relevant chunks using hybrid search: vector similarity + keyword matching + graph traversal + confidence boost
4. **Evolves** knowledge over time with version tracking and archival
5. **Validates** knowledge through confirmation/refutation with lifecycle management

Claude decides what metadata to attach. The server handles embedding, storage, linking, and retrieval mechanically.

## Architecture

```
Claude Code <─stdio MCP─> client.ts <─HTTP JSON-RPC─> daemon.ts <──> KuzuDB
                                                          |
                                                     Dashboard (HTTP + SSE)
```

```
┌──────────────────────────────────────────────────┐
│         Entry Point: CLI (src/cli.ts)             │
│  Arg parsing · config resolution · project detect │
├──────────────────────────────────────────────────┤
│       Layer 1: MCP Server (daemon + client)       │
│  client.ts (stdio MCP) <-> daemon.ts (HTTP RPC)   │
│  zod validation · startup lifecycle · shutdown     │
├──────────────────────────────────────────────────┤
│       Layer 2: Tool Handlers (src/tools/)          │
│  store | query | list | link | evolve              │
│  delete | validate | promote                       │
├──────────────────────────────────────────────────┤
│       Layer 3: Knowledge Engine (src/engine/)      │
│  Embedder (Ollama) | Retriever | Linker            │
│  Confidence scoring + temporal decay               │
├──────────────────────────────────────────────────┤
│       Layer 4: Storage (src/storage/kuzu.ts)       │
│  KuzuDB: graph + vector (HNSW, cosine, 1024 dims) │
│  1 node table · 15 relationship tables             │
└──────────────────────────────────────────────────┘
```

## Project Structure

```
knowledge-graph/
├── src/
│   ├── cli.ts               # CLI entry point (serve, init, stop, setup, doctor, etc.)
│   ├── config.ts            # Config schema, defaults, load/save, merging
│   ├── client.ts            # MCP stdio-to-HTTP proxy (forwards tool calls to daemon)
│   ├── daemon.ts            # HTTP server, owns KuzuDB lock, hosts dashboard
│   ├── daemon-manager.ts    # Ensures daemon is running, spawns if needed
│   ├── core.ts              # Creates and wires engine components (used by daemon)
│   ├── project.ts           # Per-project .knowledge-graph/ management, discovery
│   ├── rpc.ts               # JSON-RPC 2.0 request/response utilities
│   ├── types.ts             # Interfaces, enums, relation maps, log()
│   ├── engine/
│   │   ├── embedder.ts      # Ollama bge-m3 client, SHA256-keyed LRU cache
│   │   ├── retriever.ts     # Hybrid search pipeline (vector+keyword+graph+confidence)
│   │   ├── linker.ts        # Auto-linking by similarity + suggested relations
│   │   └── confidence.ts    # Confirmation/refutation formulas, temporal decay
│   ├── storage/
│   │   └── kuzu.ts          # KuzuDB schema, CRUD, vector search, indices
│   ├── tools/
│   │   ├── store.ts         # Store handler (dedup, embed, create, link, near notes)
│   │   ├── query.ts         # Query passthrough to retriever
│   │   ├── evolve.ts        # Evolve handler (archive, re-embed, relink, preserve learning)
│   │   ├── link.ts          # Manual chunk-to-chunk linking
│   │   ├── list.ts          # Browse with filters (summary view + effective confidence)
│   │   ├── delete.ts        # Delete chunk and relationships
│   │   ├── validate.ts      # Confirm/refute handler (lifecycle state machine)
│   │   └── promote.ts       # Promote handler (lifecycle graduation)
│   └── dashboard/
│       ├── server.ts        # Dashboard HTTP handler + SSE event streaming
│       ├── events.ts        # EventBus for real-time pipeline visualization
│       ├── api.ts           # REST API handlers (stats, graph, chunks)
│       └── index.html       # Dashboard SPA (graph viz, event timeline)
├── scripts/
│   └── regression-test.ts   # 19-test regression suite
├── install.sh               # Shell install script
├── package.json
├── tsconfig.json
└── docs/                    # Deep-dive documentation
```

## Prerequisites

Node.js >= 18 with npm, git, rsync, and curl for the curl form. The installer provides `jq` (macOS with Homebrew) and
Ollama with the `bge-m3` model. See [Install](#install).

## Tool Reference

| Tool | Purpose | Key Parameters |
|------|---------|----------------|
| `knowledge_store` | Store a knowledge chunk | `content` (max 5000), `metadata` (summary, keywords, domain, category, importance, entities?, suggested_relations?, tags?, source?) |
| `knowledge_query` | Semantic + graph search | `query`, optional `filters` (domain, category, importance, tags, layer, min_confidence, lifecycle, since) |
| `knowledge_list` | Browse chunks by filters | optional `filters` (domain, category, importance, tags, source, layer, min_confidence, lifecycle, since), `limit` (default 50) |
| `knowledge_link` | Link two chunks | `source_id`, `target_id`, `relation` (15 types: relates_to, depends_on, contradicts, supersedes, triggers, requires, produces, is_part_of, constrains, precedes, is_true, is_false, transitions_to, mutates, governed_by), `reason` (supersedes only: newer note to older) |
| `knowledge_evolve` | Update chunk with versioning | `id`, `new_content`, `reason`, optional `new_metadata` |
| `knowledge_delete` | Delete chunk + relationships | `id` |
| `knowledge_validate` | Confirm or refute knowledge | `id`, `action` (confirm/refute), `evidence_kind` (reality/owner/reasoning, required for a refute), `evidence`, optional `context` |
| `knowledge_promote` | Graduate lifecycle status | `id`, `reason`, optional `new_category`, `new_importance` |

## Usage Examples

### Store knowledge

```json
{
  "content": "Repositories must use registerFactory, never registerLazySingleton, because they need runtime userId/storeId for multi-tenant isolation.",
  "metadata": {
    "summary": "Repository DI must use factory pattern for multi-tenant support",
    "keywords": ["dependency-injection", "repository", "factory", "multi-tenant", "GetIt"],
    "domain": "dependency-injection",
    "category": "rule",
    "importance": "critical",
    "entities": ["IProductRepository", "GetIt"],
    "suggested_relations": [
      { "concept": "state-management", "relation": "relates_to" }
    ]
  }
}
```

### Query knowledge

```json
{
  "query": "how to register repositories in GetIt",
  "filters": {
    "importance": "critical"
  }
}
```

### Evolve knowledge

```json
{
  "id": "abc-123-def",
  "new_content": "Updated: Repositories must use registerFactory with closure pattern...",
  "reason": "Added closure pattern example after team discussion",
  "new_metadata": {
    "keywords": ["dependency-injection", "repository", "factory", "closure", "multi-tenant"]
  }
}
```

### Validate knowledge

```json
{
  "id": "abc-123-def",
  "action": "confirm",
  "evidence": "Confirmed in src/config.ts:42 — factory pattern is used"
}
```

## Configuration

All settings live in `~/.knowledge-graph/knowledge.json`. Run `knowledge-graph setup` to create a default config, then edit it freely.

```json
{
  "db": {
    "path": "~/.knowledge-graph/data/knowledge"
  },
  "ollama": {
    "url": "http://localhost:11434",
    "model": "bge-m3"
  },
  "search": {
    "similarityThreshold": 0.82,
    "autoLinkTopK": 5
  },
  "cache": {
    "embeddingCacheSize": 10000
  },
  "dedup": {
    "similarityThreshold": 0.88
  },
  "learning": {
    "autoPromoteConfidence": 0.85,
    "autoPromoteValidations": 3,
    "confirmationBoost": 0.25,
    "refutationPenalty": 0.15,
    "confidenceSearchWeight": 0.1,
    "hypothesisInitialConfidence": 0.3,
    "decayRates": {
      "default": 0.95,
      "fact": 1.0,
      "rule": 1.0,
      "insight": 0.95,
      "question": 0.90,
      "workflow": 0.98
    }
  }
}
```

| Section | Key | Default | Description |
|---------|-----|---------|-------------|
| `db` | `path` | `~/.knowledge-graph/data/knowledge` | KuzuDB database directory (`~` expanded) |
| `ollama` | `url` | `http://localhost:11434` | Ollama API endpoint |
| `ollama` | `model` | `bge-m3` | Embedding model name |
| `search` | `similarityThreshold` | `0.82` | Min cosine similarity for auto-linking |
| `search` | `autoLinkTopK` | `5` | Max auto-link candidates per chunk |
| `cache` | `embeddingCacheSize` | `10000` | Max cached embeddings (LRU) |
| `dedup` | `similarityThreshold` | `0.88` | Min cosine similarity for deduplication |
| `learning` | `autoPromoteConfidence` | `0.85` | Min confidence for auto-promotion |
| `learning` | `autoPromoteValidations` | `3` | Min validations for auto-promotion |
| `learning` | `confirmationBoost` | `0.25` | Base boost per confirmation (diminishing) |
| `learning` | `refutationPenalty` | `0.15` | Not used by `knowledge_validate` any more |
| `learning` | `confidenceSearchWeight` | `0.1` | Weight of confidence in search scoring |
| `learning` | `hypothesisInitialConfidence` | `0.3` | Starting confidence for insights/questions |
| `learning` | `decayRates.*` | `0.95` (default) | Monthly confidence decay rate per category |

**Priority**: CLI flags > env vars > `knowledge.json` > built-in defaults

### Environment Variables

CLI flags and env vars override the config file:

| Variable | Description |
|----------|-------------|
| `KNOWLEDGE_DB_PATH` | Override `db.path` |
| `OLLAMA_URL` | Override `ollama.url` |
| `OLLAMA_MODEL` | Override `ollama.model` |

## Troubleshooting

| Issue | Solution |
|-------|----------|
| `Model bge-m3 not found` | Run `ollama pull bge-m3` |
| `Ollama not available` | Start Ollama with `ollama serve` |
| Embedding fails but server runs | Server starts anyway; queries fall back to keyword-only search |
| `Connection not initialized` | Storage failed to init — check `KNOWLEDGE_DB_PATH` is writable |
| Stale results after update | `knowledge_evolve` re-embeds and relinks; old version archived with SUPERSEDES edge |
| Duplicate content detected | Content is semantically deduplicated (cosine similarity >= 0.88); near-identical content returns existing chunk ID with `duplicate_of` and `similarity` fields |
| Dashboard won't start | Dashboard shares the daemon's auto-assigned port — check `knowledge-graph doctor` |
| The knowledge-graph MCP server lists no tools | The session started in a folder with no KG project (the server's instructions say so): start `claude` in the project root, or run `kg init` there |

## Further Reading

- [Architecture Overview](docs/architecture.md) — 4-layer architecture, data flows, config reference
- [MCP Server](docs/mcp-server.md) — CLI commands, startup/shutdown lifecycle, error handling
- [Tool Handlers](docs/tool-handlers.md) — Each tool handler's flow and behavior
- [Tool Reference](docs/tools.md) — Tool parameter specs and examples
- [Knowledge Engine](docs/engine.md) — Embedder, Retriever, Linker, Confidence
- [Storage](docs/storage.md) — KuzuDB schema, CRUD, vector index, graph schema
- [Metadata Schema](docs/metadata.md) — Metadata standards for knowledge operations
- [Claude Interaction Guide](docs/claude-interaction.md) — Full interaction flows between Claude Code and the MCP server
