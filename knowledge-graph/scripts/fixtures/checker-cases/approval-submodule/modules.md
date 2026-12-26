# Module impact

One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).

| Module | Verdict | Reason |
| --- | --- | --- |
| M02 Daemon host | unchanged | Only the usage text of kg projects gains close-asks; the command itself is M10, so M02 gains no duty and no dependency |
| M09 Hooks, goal and sessions | unchanged | install.sh only runs one more command after the project check; the hooks, goals and sessions the docs describe are the same |
| M10 PR packet | changed | close-asks.ts is added to the owned files in module.yaml and README.md |
