# U6b Evidence files and the PR/MR body: independent review (opus, read-only), 2026-12-11

Owner rulings: KG decisions e2c70c54 (structure from the template), 009dd709, 95a1a3e8, 9e36343d. Verdict: NO-GO
(H1, H2). Confirmed: the mirror never receives evidence/ or PR_BODY.md; PR5 holds; gh command quoting and
relative refs right; skill commands exist and order matches the code; issue_show cheap and never fails; an older
set without pr_body prints one info line and keeps the gate.

## HIGH
- H1 evidence.ts ~346 keys a file proof by file:<sha256>; directStatus needs every latest proof current, so after
  a commit an old screenshot stays stale forever (a re-capture is never byte-identical): row NOT_PROVEN, E2, W4
  refuses the tick. Fix: a new attach for a row replaces that row's earlier file records (or key by row+label);
  add `kg pr evidence detach <id>`.
- H2 pr-body.ts ~50-57 inlines .har/.json/.log/.txt with no secret check (HAR holds Authorization/Cookie); glab
  uploads every file; SECRET_LIKE never scans steps. Fix: at export scan inlined/attached text files and steps with
  SECRET_LIKE plus authorization/cookie patterns, one warning per file (no file change).

## MED
- M1 GitLab body: glab does not rewrite ![..](./evidence/..) -> broken images, text files twice. Fix: for glab
  attach only non-inlined files, render media with the link format, use --description-file.
- M2 file_name not checked in pr-body.ts ~31 and evidence-view.ts ~25 (records restored from a teammate's ci/runs;
  --draft export runs when the gate fails): `../../secrets.json` would be inlined. Fix: one shared X3 path check,
  skip failing records in bodyFiles, beadEvidence, hostCommand.
- M3 any file (even empty) proves a row; no attacher recorded. Fix: refuse 0-byte files; record who attached.
- M4 a screenshot saved inside the work tree makes its own attach dirty. Fix: name the untracked paths in the
  message; skill says capture outside the work tree (/tmp).
- M5 open packets on the shipped set hit K2 after the upgrade and miss the required `## 2b`. Fix: evidence_files
  required:false (sync and E1 skip it when absent).

## LOW
- L1 50-file warning should count gh images/videos only. L2 GitHub: pdf/html/other get dead relative links:
  warn listing them. L3 slots substituted sequentially (a log with {{test_result}} rewritten): one pass.
  L4 unknown host prints two commands; treat hosts containing "github" as GitHub Enterprise. L5 CLI prints
  `attached file:r-...` (X1 citation syntax): print `attached:r-...`. L6 whole-file reads (>2 GB throws; every
  lint re-hashes videos): stream hashing (or cache by size+mtime). L7 printed paths work only from the project
  root: print absolute paths. L8 docs/mcp-server.md:65. L9 no T-check for evidence_files declared outside the
  proof file. L10 issue_show: add the absolute evidence folder.
- Partial suite before fixes: build-artifact-test failed (new template files in dist not expected).

## Builder decisions
1-8 accepted with the fixes above (1 needs H1, 2 needs M4, 3 needs L5, 4 see M5, 6 needs M2, 7 plus M3).

## Lead rulings
Fix everything above in U6b, including build-artifact-test.
