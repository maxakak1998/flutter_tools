# Output
## Expected Behavior
- User can export multiple invoices in one request.
- Export runs asynchronously.
- User can check export status and download the completed file.
- Existing single-invoice download continues working.
## Expected Development Workflow
- Always do Plan first
- Wait for human approval
- Spawn adversarial subagent to find edge cases.
## Acceptance Criteria
- [ ] [R-1] User can export up to 500 invoices. (AC-2, BR-2)
- [ ] [R-2] User can only export invoices they have permission to access. (AC-1, BR-1)
- [ ] [R-3] Export returns an export ID. (AC-1)
- [ ] [R-4] Completed export provides a downloadable file. (AC-1)
- [ ] [R-5] Export activity is recorded in the audit log. (AC-2, BR-3)
## Edge Cases / Failure Cases
- [E-1] More than 500 invoices → request is rejected. (R-1)
- [E-2] Unauthorized invoice → invoice is not exported. (R-2)
- [E-3] Export job fails → status shows failure. (R-4)
## Evidence Required
- [ ] [EV-1] Happy-path test (R-3, R-4)
- [ ] [EV-2] Authorization test (R-2, E-2)
- [ ] [EV-3] 500-invoice boundary test (R-1, E-1)
- [ ] [EV-4] Regression test for existing download (R-4)
