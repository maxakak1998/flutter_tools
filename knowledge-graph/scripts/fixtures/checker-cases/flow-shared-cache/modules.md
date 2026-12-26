# Module impact

One row per module the change touches. Verdict: changed (this change edits the module's docs folder) or unchanged (write why the docs still hold).

| Module | Verdict | Reason |
| --- | --- | --- |
| M02 Daemon host | unchanged | `src/project.ts` gets one ignore line and saves the first manifest whole; what the daemon host does and its contract are as before. |
| M06 Git sync and attachments | changed | `module.yaml` lists the new `src/sync/write-file.ts`. |
| M09 Hooks, goal and sessions | unchanged | Only the health check's worktree line in `src/cli.ts` changes; no hook, goal or session behaviour. |
| M10 PR packet | unchanged | The commit check and rule X4 now do what the module's documented rules say (the settings of the folder an action acts on); no new part, dependency or contract. |
