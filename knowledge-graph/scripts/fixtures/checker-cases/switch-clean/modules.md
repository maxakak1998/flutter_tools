# Module impact

One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).

| Module | Verdict | Reason |
| --- | --- | --- |
| M02 Daemon host | unchanged | only the KG_FORMAT and ARTIFACTS_HASH constants in src/version.ts change; the purpose, limits, contract, diagrams and decisions of the daemon do not. |
| M09 Hooks, goal and sessions | unchanged | only the shipped kg-work skill text and its earlier-version list in artifacts.json change; no hook, command or contract of the module does. |
| M10 PR packet | unchanged | its docs list the approval files and the gate, both unchanged; no module doc says when `kg change ask` writes a record or what an unset point is, so none is now wrong. |
