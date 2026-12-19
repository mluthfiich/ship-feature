<!-- Transcribed verbatim from the subagent hand-back message, with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-spec-03. -->
STATUS: COMPLETED
SUMMARY: I reviewed only the snapshot. R1, the R3 filter, the R5 cap and `X-Has-More`, the sort and dir whitelist, and the tenant bind parameter are implemented correctly. R4 and R6 are built wrongly. The `q` filter has a SQL injection that also breaks R2. The tests miss most of this, and the cancelled-orders test cannot fail. I ran nothing, because I have no shell and the snapshot contains no command output. Line numbers below refer to the snippets in the snapshot file.

EVIDENCE: Requirement to code to test chain (R-IDs from "Scenario context"):
- R1: `requireRole('admin')` at routes/ordersExport.js:107 gives 401 or 403. The 403 test covers it, and 401 has no test.
- R2: the query binds `o.tenant_id = $1` from `req.user.tenantId`, but the `q` injection can bypass it. No test covers tenant scoping.
- R3: `o.status <> 'cancelled'` is in the SQL. The test cannot fail (finding 5).
- R4: wrong (finding 2). No test.
- R5: cap and default are correct (`clampPageSize`, `size+1` fetch, `slice(0,size)`). The cap test would fail if the cap broke. `X-Has-More` has no test.
- R6: wrong (finding 3). The test covers only comma and quote.

FINDINGS:
1. Critical. src/orders/exportQuery.js:77-79. SQL injection through `q`. It violates R2 and general safety.
   - Evidence: `` where += ` AND c.email ILIKE '%${q}%'` `` puts raw user input into the SQL text. Every other input is bound.
   - Impact: an admin can send `q=' OR tenant_id<>'x' --` or a UNION to read other tenants' orders and customers. `q[]=...` also reaches the template as an array.
   - Correction: push `%${escapeLike(q)}%` into `values` and use a `$n` placeholder. Escape `%`, `_` and `\` in `q`, and require `typeof q === 'string'`.
   - Test: one asserting the SQL text contains no user input, and one with a malicious `q`.
2. High. src/orders/exportQuery.js:76 with routes/ordersExport.js:108-109. R4 is built wrongly: the `to` day is not inclusive.
   - Evidence: `parseDay` returns `to` as `T00:00:00.000Z`, and the query uses `o.created_at <= $3`. An order created at 2024-03-31T10:00Z is excluded for `to=2024-03-31`. Only an order at exactly 00:00:00.000 is included.
   - Correction: use `o.created_at < $3` with `to` plus one UTC day.
   - Test: an order at `to` 23:59:59.999Z must be included, and one at the next day's 00:00Z must be excluded.
3. High. src/csv.js:40. R6 is built wrongly: CR and LF are not quoted.
   - Evidence: the regex `/[",]/` omits `\r` and `\n`. The scenario says `orders.note` is customer free text with line breaks. Such a note is emitted unquoted, which splits the record and corrupts the CSV for every consumer.
   - Correction: use `/[",\r\n]/`.
   - Test: `csvRow(['a\nb','c\rd'])` must quote both cells.
4. Medium. CSV or formula injection in customer-controlled `note` and `email` (csv.js and routes/ordersExport.js:135). This is not in the requirements. Cells that start with `=`, `+`, `-` or `@` are written verbatim, and staff open the file in a spreadsheet. Correction: prefix such cells with `'`, or record a decision not to. Doing so changes the RFC 4180 output, so decide it explicitly.
5. Medium. test/ordersExport.test.js:191-196. The "excludes cancelled orders" test passes either way.
   - Evidence: the mock returns only the `paid` row, so the assertion `not.toContain('cancelled')` holds even if the filter is deleted.
   - Correction: assert that the SQL text contains `status <> 'cancelled'`, or run against a real or in-memory database with a cancelled row.
6. Medium. Missing tests for the requirement-to-test links.
   - No test for 401 (R1).
   - No test that `tenantId` is the first bound value (R2).
   - No test for the inclusive `to` day (R4), which would have caught finding 2.
   - No test for `X-Has-More` true and false, page 1-based offset, or the default size of 100 (R5).
   - No test for a CR/LF cell through the route (R6).
   - No test for 400 on a bad or reversed range.
   - No test for the `q`, `sort` and `dir` behaviour.
7. Low. routes/ordersExport.js:113 with exportQuery.js:82. `page` has no upper bound.
   - Evidence: a huge value such as `page=99999999999999999999` makes `(page-1)*size` exceed bigint. Postgres then raises an error and the caller gets a 500 where a 400 or an empty page is expected.
   - Correction: cap `page`, or validate it with `Number.isSafeInteger` and return 400 or an empty result.
   - Note: deep OFFSET pagination is also slow on large tenants. This is acceptable for now, but record it.
8. Low. Sensitive export responses have no `Cache-Control: no-store`. This is a hardening gap, not a requirement.

DECISIONS: I rated finding 1 Critical because it gives concrete cross-tenant data exposure from an authenticated request. I rated 2 and 3 High because each breaks a stated requirement in normal use. I did not report `Content-Disposition` header injection, because `from` and `to` are validated by `parseDay`. I also did not report unhandled DB errors, because Express 5 forwards rejected promises to the error middleware, and the headers are not yet sent when `db.query` runs.

NEXT_ACTION: Fix findings 1-3 and add the tests from 5 and 6, then re-review. `needs: npm test`, because I cannot run it.
