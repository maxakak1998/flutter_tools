EPIC: Teammates can set a default page size for the invoice list

# In short
This fixture is a small, invented Epic used to test the plan review. A teammate can choose how many invoices the list shows per page; the default is 25. The change also raises the project's settings format number so older tools notice the new setting.

# Problem
Today the invoice list always shows 20 rows and teammates with long lists scroll a lot (source: human:owner 2026-12-01). This is a new feature, not a fault, so it needs no proven cause.

# Goal
A teammate sets the page size once and every invoice list uses it.

# Terms
- Page size: how many invoice rows one page of the list shows.
- Settings format number: a whole number written in the settings file; tools compare it to know which settings they can read.
- Gate: the check `kg change gate`, which the lead runs before a change merges.

# Users
- A teammate who reads long invoice lists.

# User journey
1. The teammate opens Settings and types a page size.
2. The invoice list shows that many rows per page.

# Business rules
- [BR-1] The page size is a whole number from 5 to 100; the default is 25. Example: 30 is accepted, 500 is refused.
- [BR-2] The settings format number is 36 after this change. Example: a tool that reads number 35 shows a notice about the new setting.
- [BR-3] The settings format number is one above the base's value at merge time. Example: when another change merges first and takes 36, this change takes 37.
- [BR-4] The lead runs the gate at merge, so the merge check is the lead's own step and not part of this change's proof. Example: the lead runs the gate on the pull request before pressing merge.

# Assumptions & Constraints
- The settings file already exists for every teammate.

# Out of scope
- Per-user page sizes on the server.

# Acceptance criteria
- [AC-1] When a teammate sets the page size to 30, then the invoice list shows 30 rows per page.
- [AC-2] When the change is ready, then `kg change gate` exits 0.
- [AC-3] When a teammate sets the page size to 500, then the setting is refused with a message that names the range 5 to 100.

# Edge cases
- [E-1] When the setting is empty, then the list uses 25 rows.
