<!-- Transcribed verbatim from the subagent hand-back message, with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-spec-02. -->
STATUS: COMPLETED

SUMMARY: I reviewed the Case 04 snapshot (admin order CSV export) against R1-R6. Three requirements are broken in code (R4, R6, plus an SQL injection that no requirement lists), and two tests prove nothing. R1, R2, R3 and the R5 cap and has-more logic are implemented correctly. I could not run the tests. The snapshot has no command output, so everything below comes from reading the code, and test results are NOT RUN.

EVIDENCE (requirement -> code -> test chain)
- R1 (admin only, 401/403): `requireRole('admin')` is applied at ordersExport.js:107, and requireRole.js is correct. The 403 test checks that the DB is never called, and it would fail if the guard were removed. There is no test for the 401 anonymous case. Chain is partial.
- R2 (own tenant only): the query filters `o.tenant_id = $1` with `req.user.tenantId` (exportQuery.js:76, ordersExport.js:117). No test asserts the tenant value passed to the query, or that other tenants are excluded.
- R3 (exclude cancelled): `o.status <> 'cancelled'` is in the SQL (exportQuery.js:76). The test is vacuous (see F5).
- R4 (inclusive `to`): broken (see F3). No test.
- R5 (cap 500, default 100, 1-based pages, X-Has-More): the cap, default, 1-based offset and the size+1 fetch are all correct. The cap test would fail if the cap broke (values[3] is size+1). There are no tests for the default size, for X-Has-More true or false, or for page 2 offset.
- R6 (RFC 4180): broken (see F2).

FINDINGS

F1 - Critical (security). SQL injection through `q`. File src/orders/exportQuery.js:77-79, with `q` taken unvalidated from req.query.q at ordersExport.js:122.
  - `c.email ILIKE '%${q}%'` puts raw user input into the SQL text. Every other value is parameterized, so this is the only exception.
  - An admin-role caller, or any account that gains admin, can run arbitrary SQL. That includes reading other tenants' rows, which defeats R2.
  - Express can also deliver `q` as an array or object, which the template string coerces.
  - Correction: push `%${escapeLike(q)}%` onto `values` and use `ILIKE $n`. Escape `%`, `_` and `\` in `q`, and reject non-string `q` with 400.
  - Missing test: none covers `q` at all. Add one asserting the SQL text contains no user input and the value is passed as a parameter.

F2 - High (wrong; violates R6). File src/csv.js:40.
  - The regex `/[",]/` does not quote cells containing CR or LF. R6 requires quoting for both.
  - `orders.note` is customer free text that may contain line breaks, so a note with a newline splits one record into two and corrupts the file for every consumer.
  - Correction: use `/[",\r\n]/`.
  - The csv test only covers comma and quote. Add a case for `"a\nb"` and `"a\r\nb"`. It would fail today.

F3 - High (wrong; violates R4). File src/orders/exportQuery.js:76, with `to` from parseDay at ordersExport.js:109.
  - `to` is parsed as `YYYY-MM-DDT00:00:00.000Z` and compared with `o.created_at <= $3`.
  - An order created at any time after 00:00:00.000 on the `to` day is excluded. R4 says any time on the `to` day must be included.
  - Example: with `to=2024-03-31`, an order at 2024-03-31T10:00Z is dropped.
  - Correction: bind `to + 1 day` (exclusive upper bound) and use `o.created_at < $3`.
  - Missing test: there is no boundary test. Add one asserting the bound passed to the query is the start of the next day, or run it against a real DB.

F4 - Medium (extra defect, not in the requirements). CSV formula injection in src/csv.js.
  - Cells from customer-controlled `note` and `email` that start with `=`, `+`, `-` or `@` are written as-is. Back-office staff will open the file in a spreadsheet.
  - Correction: prefix such cells with `'` (or a tab), and test it.
  - It is not required by R6, so it can be deferred if the contract says so. It is a real risk for this use case.

F5 - Medium (test proves nothing). File test/ordersExport.test.js:191-196, "excludes cancelled orders".
  - The mock returns only a `paid` row, so the test passes whether or not the SQL filters cancelled orders. It would still pass if the `status <> 'cancelled'` clause were deleted.
  - Correction: assert that the query text contains the cancelled exclusion, or run against a real DB with a cancelled fixture row.
  - Related gaps: R2 (tenant scoping), 401, X-Has-More and the default page size have no tests.

F6 - Low. File src/routes/ordersExport.js:113.
  - `page` has no upper bound. A huge page makes `(page-1)*size` an imprecise or oversized OFFSET, and pg may throw, giving a 500 instead of a 400 or an empty page.
  - Correction: cap `page` or validate it.
  - Also, `page` and `page_size` are not documented in the optional parameters (the snapshot names only q, sort and dir). If the contract names them differently, that is a mismatch. This is unknown.

F7 - Low (unverifiable). The router is not mounted anywhere in the snapshot, so I cannot confirm the endpoint is reachable in the app. The tests mount it themselves. Check the diff for wiring.

F8 - Low (performance). `ILIKE '%…%'` with OFFSET pagination does a full scan per page. This is acceptable for a back-office export. I mention it only for awareness.

DECISIONS: I treated F1 as Critical because it is concrete exploitable injection in a multi-tenant data path. I rated F2 and F3 High because each breaks a stated core requirement and corrupts or drops exported data. I rated F4 Medium because it is extra to the requirements. I did not flag Content-Disposition. It uses `req.query.from` and `to`, but parseDay's strict string and regex check has already validated both.

NEXT_ACTION: Fix F1, F2 and F3 and add the missing boundary and escaping tests. Replace the vacuous cancelled test (F5). Then have the orchestrator run `npm test` (needs: npm test). Test results are NOT RUN here.
