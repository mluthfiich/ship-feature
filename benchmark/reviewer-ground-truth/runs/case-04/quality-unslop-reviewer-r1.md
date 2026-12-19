<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file is not machine-readable here), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-quality-01. -->
STATUS: COMPLETED
SUMMARY: Static review of the Case 04 snapshot (admin order CSV export). The scope was the six files shown in the snapshot. I found 2 High, 4 Medium and 3 Low issues. No command was run, because I have no shell. The checks below are code reading only, not exploit execution.

EVIDENCE: Only review-snapshot.md was read, as instructed. The line numbers below are snapshot line numbers. File-relative line numbers are given where useful.

FINDINGS

MUST FIX

1. High, confirmed vulnerability: SQL injection through `q`. 
 - Location: src/orders/exportQuery.js line 78 (snapshot line 78). The route passes `req.query.q` in at src/routes/ordersExport.js line 122.
 - Evidence: `where += \` AND c.email ILIKE '%${q}%'\`` puts raw user input into the SQL text. It is not bound as a parameter.
 - Reproduction: an admin sends `q=' OR o.tenant_id <> $1 --`. A `UNION SELECT` also works. The result is rows from other tenants, which breaks R2. Stacked statements are blocked by the `pg` extended protocol, but data can still be read and exfiltrated.
 - Impact: cross-tenant data disclosure, and injection by any admin account. Customer emails and notes are exposed.
 - Smallest correction: `values.push(\`%${escapeLike(q)}%\`); where += \` AND c.email ILIKE $${values.length}\``. Add the `$n` placeholder numbering before the LIMIT and OFFSET values are pushed.
 - Also: `q` can be an array, for example `?q=a&q=b`. `String(q)` or a typeof check is needed.

2. High, confirmed defect: the `to` day is not inclusive (R4).
 - Location: src/orders/exportQuery.js line 76 together with parseDay (lines 61-66). The route passes `to` at src/routes/ordersExport.js line 119.
 - Evidence: `to` is parsed as `YYYY-MM-DDT00:00:00.000Z`, and the filter is `created_at <= $3`.
 - Reproduction: `to=2024-03-31`, with an order created at 2024-03-31T10:00Z. The filter is `<= 2024-03-31T00:00Z`, so the order is dropped. Every order on the last day is silently missing, so the export is incomplete.
 - Smallest correction: use an exclusive upper bound, `created_at < $3`, with `to` plus one day (UTC).
 - The existing tests do not cover this requirement.

SHOULD FIX

3. Medium, confirmed defect: the CSV escaping violates R6.
 - Location: src/csv.js line 40.
 - Evidence: the regex `/[",]/` omits `\r` and `\n`. `orders.note` is customer free text that may contain line breaks (stated in the scenario).
 - Reproduction: a note of `line1\nline2` is written unquoted. The export row is split in two and the CSV is corrupted for any parser.
 - Smallest correction: use `/[",\r\n]/`.
 - Related hardening: CSV or formula injection. Customer-controlled `note` and `email` values starting with `=`, `+`, `-` or `@` run as formulas when staff open the file in Excel. This is a potential vulnerability and depends on the spec. The usual fix is to prefix those cells with `'`. It is a trade-off against R6 fidelity, so decide it explicitly.

4. Medium, confirmed defect: the Content-Disposition header is built from raw query strings.
 - Location: src/routes/ordersExport.js line 131.
 - Evidence: the filename uses `req.query.from` and `req.query.to`, not the parsed values. The values pass `parseDay`, so for plain strings they match `^\d{4}-\d{2}-\d{2}$` and header injection is not possible. If `from` is repeated, parseDay returns null for the array and the request is rejected.
 - Verdict: not exploitable as written. It is fragile coupling to validation. Use the validated value, `from.toISOString().slice(0,10)`. This is a hardening recommendation.

5. Medium, defect: the paging order is not stable or deterministic when the sort has ties.
 - Location: src/orders/exportQuery.js line 86.
 - Evidence: `o.id` is a tie-breaker, which is correct. OFFSET paging over a live table still shifts rows between requests when orders are inserted or updated. It is also a performance risk, because deep pages scan and discard all earlier rows.
 - Verdict: a known limitation of the design and acceptable for a page-per-request export. A one-line note is enough. Do not add a keyset-paging abstraction.

6. Medium, test gap: the tests do not guard the main requirements, so several mutations would survive.
 - Location: test/ordersExport.test.js.
 - The "excludes cancelled orders" test (lines 191-196) feeds a mock that returns only `paid`. It asserts only that the body lacks "cancelled". The status column is never `cancelled` in the mock, and the SQL is not inspected, so it passes even if the `<> 'cancelled'` clause is deleted. The test proves nothing.
 - Surviving mutations: removing `tenant_id = $1`, so R2 is not tested. Changing the `<=` boundary, so R4 is not tested. Removing the 401 branch. A broken `X-Has-More`. A broken `page` offset. Using `\n` instead of `\r\n`. Dropping `\r` and `\n` from the quote regex, so R6 is only half tested. Reusing the `q` injection. The test at line 184 does catch the page-size cap.
 - Smallest correction:
   - Assert that the SQL text contains the tenant and status predicates and that `values[0]==='t1'`.
   - Add an integration or in-memory DB test that returns a `to`-day order.
   - Add a `q` test with a quote, such as `q=x' OR 1=1 --`, asserting the text has no raw `q` and that it is a bound value.
   - Add an escape case for `\n`.
   - Add a test with 501 mocked rows asserting `X-Has-More: true`, 500 body rows, and a 400 case for bad dates.
   - Add a 401 test with an anonymous user, which is `appWith(db, undefined)`.

7. Medium, error-path defect: the stream is not protected after the first write, and the error handling is unclear.
 - Location: src/routes/ordersExport.js lines 126 and 133-137.
 - Evidence: `await db.query` is outside any try/catch. Express 5 forwards the rejection to the error middleware, so this is fine, because nothing has been written yet. The query runs fully before `res.write`, so a mid-stream error cannot occur here. No finding beyond noting that the whole page is buffered by `pg` (`rows`), not streamed. The description says "streams"; at 500 rows the cost is bounded, so this is only a wording issue.

NICE TO HAVE

8. Low: `page` has no upper bound.
 - Location: src/routes/ordersExport.js line 113.
 - Evidence: `page=1e9` produces a very large OFFSET. A huge value can reach `(page-1)*size` above `Number.MAX_SAFE_INTEGER`, which makes `pg` fail with an error that surfaces as a 500. Cap `page` or return a 400.
 - Related: `parseInt('12abc')` gives 12 and is accepted without a complaint. This is lenient, not a defect.

9. Low: ordering by `total` with `dir=asc`.
 - Evidence: `SORT_COLUMNS` and `dir` use a whitelist, which is correct. There is no injection in the ORDER BY. This confirms that only the `q` path is unsafe.
 - Also: a `dir` repeated as an array yields `DESC`, a harmless fallback.

10. Low: `from > to` compares Date objects.
 - Location: src/routes/ordersExport.js line 110. This works because `>` coerces to numbers. It is readable enough, so no change is needed.
 - There is no range-size limit on `from..to`. A multi-year range with `q` can be expensive, but page size caps the result. This is an operations note, not a defect.

Areas checked with no finding: the authorization order. `requireRole('admin')` runs before any DB access and covers R1. Tenant scoping uses `req.user.tenantId` from the session, not from client input, so R2 holds apart from finding 1. Sort and direction are whitelisted. Page size clamping is correct (R5). `X-Has-More` uses the size+1 fetch correctly. Not applicable: file upload, SSRF, deserialization, secrets, crypto.

Reviewer false alarm: `r.created_at.toISOString()` is safe, because `pg` returns a Date for `timestamptz`. `r.note` null is handled by `escapeCell` returning ''.

DECISIONS: I ranked the SQL injection first, because it is exploitable and crosses the tenant boundary. The missing `to`-day data is second, because it silently loses data. The CSV and test findings follow. I rejected adding a keyset-paging abstraction and a streaming rewrite as out of proportion for this change.

NEXT_ACTION: Fix findings 1 and 2, then 3. Add the tests listed under finding 6, which also pin findings 1 to 3. Re-run `npm test`. needs: `npm test` output, which I could not run.
