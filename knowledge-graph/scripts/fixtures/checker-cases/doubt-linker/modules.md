# Module impact

One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).

| Module | Verdict | Reason |
| --- | --- | --- |
| M01 MCP proxy | unchanged | The knowledge_validate tool gains one optional parameter and a description; the proxy still forwards calls unchanged, so its limits, contract and diagrams hold. |
| M02 Daemon host | unchanged | The daemon passes the kind and the session to the handler and runs one field adoption before it listens, a step inside its start-up; its purpose, contract and diagrams hold. |
| M03 Knowledge tools | changed |  |
| M04 Search engine | unchanged | Search ranks and filters as before; a result only carries an extra optional doubt field, so the ranking contract and diagrams hold. |
| M05 Work tracking | unchanged | issue_orphans, the back-scan and linked rows leave out or annotate chunks; no bead or task behaviour, contract or diagram changes. |
| M06 Git sync and attachments | changed |  |
| M07 Storage | changed |  |
| M09 Hooks, goal and sessions | unchanged | Hook texts append one suffix for a doubted note; no hook is added, and the request, budget and diagrams hold. |
