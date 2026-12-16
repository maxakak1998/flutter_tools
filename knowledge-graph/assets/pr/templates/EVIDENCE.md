# Evidence
## 1. Summary
Briefly describe what was implemented.
- PR: `<PR URL>`
- Commit: `<commit SHA>`
- Related: `<related changes>`
## 2. Output Validation
| Requirement | Evidence | Status |
| ------------------------- | ---------------------------------- | ------------------------ |
| `<OUTPUT.md requirement>` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |
| `<OUTPUT.md requirement>` | `<code / test / API / screenshot>` | PASS / FAIL / NOT_PROVEN |
## 2b. Evidence Files
Files that prove a row (a recording or screenshots for a UI, a request/response transcript or logs for an API, a test report, a query result). Attach each with `kg change evidence attach`; `kg change evidence sync` fills this table.
| Proof row | Evidence file | Kind | SHA-256 | Replay steps |
| --- | --- | --- | --- | --- |
| `<EV id>` | `<file under evidence/>` | `<image / video / log / har / json / csv / report>` | `<sha256>` | `<replay steps>` |
## 3. Test Result
```text
<Test command>
<Test result>
```
Example:
```text
npm test
32 passed
0 failed
```
## 4. Reproduce Failure
For each known failure, provide the exact steps or command to reproduce it, then state the expected and actual behavior.
### `<failure title>`
```text
<reproduction steps or command>
```
- Expected: `<expected behavior>`
- Actual: `<actual behavior>`
If no failures were found:
```text
None.
```
## 5. Notes
Deviations, known issues, or missing evidence.
If none:
```text
None.
```
