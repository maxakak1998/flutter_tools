# Module impact

One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).

| Module | Verdict | Reason |
| --- | --- | --- |
| M01 MCP proxy | unchanged | the session part still proxies each tool; it adds one field to knowledge_store and one branch of the error classing, described in .claude/rules/daemon-client.md; the module contract and diagrams name neither |
| M02 Daemon host | unchanged | the shared part still dispatches each call to its handler; the added refusal check lives in M03 and the module diagrams do not list the steps of one call to that detail |
| M03 Knowledge tools | changed | module.yaml owns src/tools/guards.ts |
| M09 Hooks, goal and sessions | unchanged | one script stays silent for a server refusal; the set of hooks and scripts is the same, described in docs/hooks-deep-dive.md |
