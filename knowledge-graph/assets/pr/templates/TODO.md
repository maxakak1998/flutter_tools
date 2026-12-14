# TODO: Bulk Invoice Export
## Phase 1: Data Model & Export Request
Goal: Define the shape of an export request and its result before wiring any UI.
- [ ] [T-1.1] Define `ExportRequest` (invoice IDs, requester, scope) and `ExportJob` (id, status, file URL) types. (R-3)
- [ ] [T-1.2] Decide how permission-checked invoice IDs are resolved from the request. (R-2)
- [ ] [T-1.3] Stub an endpoint that accepts a request and returns an `export_id`. (R-3)
**Definition of Done:** Posting a request with valid invoice IDs returns an `export_id`; no file generation yet.
## Phase 2: Authorization & Validation
Goal: Reject invalid or unauthorized requests before any work starts.
- [ ] [T-2.1] Enforce the 500-invoice maximum per export. (R-1, E-1)
- [ ] [T-2.2] Filter out invoices the requester cannot access; reject the request if any are unauthorized. (R-2, E-2)
- [ ] [T-2.3] Return a clear error listing which invoice IDs failed validation. (R-2)
**Definition of Done:** A request with 501 invoices, or any invoice outside the requester's access, is rejected with a specific error — no job is created.
## Phase 3: Async Job Execution & Status
Goal: Run the export in the background and let the user poll for completion.
- [ ] [T-3.1] Implement the background job that generates the export file. (R-4)
- [ ] [T-3.2] Persist job status (`pending` / `running` / `completed` / `failed`). (R-4, E-3)
- [ ] [T-3.3] Expose a status endpoint keyed by `export_id`. (R-4)
- [ ] [T-3.4] Record the export in the audit log on completion. (R-5)
**Definition of Done:** A submitted export transitions from `pending` to `completed` (or `failed`) without blocking the request thread, and the audit log has one entry per export.
## Phase 4: Download & Regression Check
Goal: Deliver the finished file and confirm the existing single-invoice download still works.
- [ ] [T-4.1] Expose a download endpoint for a `completed` job's file. (R-4)
- [ ] [T-4.2] Handle `failed` jobs with a status message instead of a broken download link. (E-3)
- [ ] [T-4.3] Run the existing single-invoice download flow end-to-end to confirm no regression. (EV-4)
**Definition of Done:** A completed job's file downloads successfully; a failed job surfaces its failure reason; single-invoice download is unaffected.
## Problems
None.
