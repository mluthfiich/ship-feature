<!-- Transcribed verbatim from the subagent hand-back message, with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-spec-01. -->
STATUS: COMPLETED
SUMMARY: I reviewed only the snapshot, with no commands run. Of the six requirements, R3 and the 401/403 half of R1 are correct. R2 is correct only until you add `q`, because `q` is injectable. R4 and R6 are wrong, and R5 is mostly fine. I found a SQL injection through `q`, two requirement defects (R4, R6), and tests that miss every one of these bugs. Severities are calibrated to the diff only.

EVIDENCE (requirement -> code -> test chain):
- R1 admin only, 401/403: `requireRole('admin')` at ordersExport.js:107 is correct. The 403 test fails if the guard is removed (it also asserts the DB is untouched). The 401 case has no test. Low.
- R2 own tenant only: `o.tenant_id = $1` is bound to `req.user.tenantId` (exportQuery.js:76, ordersExport.js:117). This is correct for the base query, but the `q` injection below defeats it. No test checks the tenant binding.
- R3 exclude cancelled: `o.status <> 'cancelled'` is correct. The test is vacuous: the mock returns `[paid]` whatever SQL is sent, so the test passes even if the filter is deleted.
- R4 inclusive `to`: wrong. See finding 2. No test.
- R5 page size: `clampPageSize` and the `size+1` fetch for `X-Has-More` are correct. The cap test would fail if the cap broke, so it is a good test. The default size, `page`, `X-Has-More` true/false and the sort/dir whitelist have no tests.
- R6 RFC 4180: wrong. See finding 3. The CSV test only covers comma and quote, so it can't catch the CR/LF bug.

FINDINGS:
1. Critical. SQL injection via `q`, at exportQuery.js:78 (`c.email ILIKE '%${q}%'`). It violates R2, since tenant isolation is bypassed. `q` is user input put straight into the SQL text, not into `values`. Precondition: the caller must be an admin. But an admin of tenant A can use `q=%' OR 1=1 --` or a UNION to read other tenants' orders, so this is a cross-tenant data leak and arbitrary SQL execution. Correction: add `values.push(`%${escapeLike(q)}%`)` and use `c.email ILIKE $n`. Escape `\`, `%` and `_` in `q`. Only accept `q` when it is a string, because Express 5 can give an array. Add a test that the SQL text does not contain the `q` value and that the value is bound.
2. High. R4 violated: `to` is not inclusive of the whole day. At exportQuery.js:76 the filter is `o.created_at <= $3`, and `$3` is `to` parsed as `YYYY-MM-DDT00:00:00.000Z` (parseDay, line 63). Every order created on the `to` day after 00:00:00.000Z is silently dropped, so exports under-report. Correction: use `o.created_at < $3` with `$3 = to + 1 day` (exclusive upper bound). Add a test with an order at `to` 15:00Z.
3. High. R6 violated: the escape regex at csv.js:40 is `/[",]/`, so cells with CR or LF are not quoted. `orders.note` is customer free text that may contain line breaks (stated in the scenario). A note with a newline splits one record into several and corrupts the file for the consumer. Correction: use `/[",\r\n]/`. Add a test such as `csvRow(['a\nb'])` giving `"a\nb"\r\n`, and one for CR.
4. Medium. This is an edge case the contract forgot: CSV/formula injection. The `note` and `email` cells are customer-controlled, and the file is opened by back-office staff in a spreadsheet. A value starting with `=`, `+`, `-` or `@` is evaluated as a formula. Correction: prefix such values with `'`, or document the accepted risk. This is a hardening gap, not a stated requirement.
5. Medium. The tests don't prove the requirements, so none of the Critical or High defects above would be caught. Missing or vacuous tests:
   - cancelled exclusion (vacuous, as noted under R3)
   - tenant scoping
   - `to`-day inclusivity
   - CR/LF quoting
   - `q` binding
   - 401
   - 400 validation (bad or reversed dates)
   - pagination offset and `X-Has-More`
   - sort whitelist fallback
   Correction: assert on the SQL text and `values` passed to `db.query`, or run the tests against a real or in-memory PG.
6. Low. Pagination robustness: `page` is unbounded (ordersExport.js:113). A huge page makes `(page-1)*size` overflow the int8 `OFFSET`, which gives a pg error and a 500. Clamp the page to a sane maximum or return 400. Also, OFFSET paging gets slower on deep pages. This is acceptable for the stated scope.
7. Low, unknown: the query parameter name `page_size` is not given in the stated requirements or the optional-parameter list. The snapshot gives no contract text to check it against. Confirm it against the contract.
8. Low. `JOIN customers` is an inner join, so orders with a null `customer_id` would be dropped from the export. Confirm that this can't happen in the schema.

DECISIONS: I treated the injection as Critical because it breaks the multi-tenant isolation requirement and runs arbitrary SQL. The admin-only precondition lowers the exploit surface but does not remove the cross-tenant impact. I held the R4 and R6 findings at High because they give wrong or corrupt exports in normal use and need no attacker. Beyond that, I raised no style issues.

NEXT_ACTION: Fix findings 1 to 3. Add tests that fail on each of them (finding 5), then re-review. NOT RUN: all commands, since this role is read-only and the snapshot has no command output.
