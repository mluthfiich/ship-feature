<!-- Transcribed verbatim from the subagent hand-back message, with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-quality-02. -->
STATUS: COMPLETED

SUMMARY: I reviewed Case 04 (admin order CSV export) by static inspection of the snapshot only. Scope was the 5 files in the snapshot (4 new, plus the unchanged `requireRole` as context). I did not read the repo or run anything. Two requirements fail (R4, R6), one confirmed SQL injection breaks R2, R3 and the whole tenant boundary, and two of the four tests cannot fail on the defects that matter. Findings are listed below by severity. The "Security areas" and "Simplicity" sections that follow list what I checked and found clean.

EVIDENCE: The line numbers below are snapshot line numbers. Security areas not applicable or clean: authz order (R1 is enforced by `requireRole` before any DB access), sort/dir (whitelist via Map, fixed ASC/DESC), LIMIT/OFFSET (bound parameters), Content-Disposition (filename uses `from`/`to`, but both were validated by `parseDay` and so are plain `YYYY-MM-DD` strings). No file uploads, secrets, or SSRF surface.

FINDINGS:

MUST FIX

1. CRITICAL, confirmed vulnerability (static, not exploited): SQL injection through `q`, which also bypasses tenant isolation (R2) and the cancelled filter (R3).
   - Evidence: `src/orders/exportQuery.js:78` has ``where += ` AND c.email ILIKE '%${q}%'` ``. `q` comes straight from `req.query.q` (`ordersExport.js:122`) with no validation or parameter binding.
   - Reproduction: an admin of tenant t1 sends `q=%' OR '1'='1`. The WHERE clause becomes `tenant_id=$1 AND status<>'cancelled' AND created_at>=$2 AND created_at<=$3 AND c.email ILIKE '%%' OR '1'='1%'`. AND binds tighter than OR, so the whole tenant, status and date predicate is neutralised. The response then contains every tenant's orders, cancelled ones included, with customer emails and notes.
   - `UNION SELECT` payloads also work. `pg` parameterised queries reject stacked statements, but `UNION` can still read other tables. With Express 5's qs parsing, `q` may also be an array or object, which is stringified into the SQL.
   - Preconditions: any authenticated admin account.
   - Impact: cross-tenant PII disclosure and read access to arbitrary tables.
   - Smallest fix: `values.push(`%${escapeLike(q)}%`); where += ` AND c.email ILIKE $${values.length}`;`. Reject non-string `q`. Escape `%`, `_` and `\` so they are treated as literals. Push `q` before the LIMIT/OFFSET values so the placeholder numbers stay correct. Add a regression test that `q` never appears in `text`.

2. HIGH, requirement defect (R4): the `to` day is not inclusive.
   - Evidence: `parseDay` returns midnight UTC (`exportQuery.js:63`). The query uses `o.created_at <= $3` (`:76`) with `to` passed unchanged (`ordersExport.js:119`).
   - Reproduction: `to=2024-03-31`. An order created at 2024-03-31T10:00Z is not exported, because the bound is `<= 2024-03-31T00:00:00Z`. Only orders created exactly at midnight match.
   - Impact: the last day of every export is silently missing. This is data loss in a financial export, and nobody is told.
   - Smallest fix: bind `to + 1 day` and use `o.created_at < $3`. Add a boundary test with an order at 23:59:59.999Z on the `to` day and one at 00:00:00Z on the next day.

3. HIGH, requirement defect (R6): CSV escaping ignores CR and LF.
   - Evidence: `src/csv.js:40` uses `/[",]/`. R6 and the schema notes say `note` is customer free text with line breaks.
   - Reproduction: a note `line1\nline2` is written unquoted. The row splits into two records, so the column count is wrong and later cells shift.
   - Impact: corrupt exports for any order with a multi-line note. A crafted note can also inject fake records.
   - Smallest fix: change the regex to `/[",\r\n]/`. Add tests for LF, CR and CRLF in a cell.

SHOULD FIX

4. MEDIUM, test quality: the `excludes cancelled orders` test cannot fail on the filter.
   - Evidence: `ordersExport.test.js:191-196`. The mock returns only a `paid` row and asserts that `res.text` does not contain `cancelled`. The test passes even if `o.status <> 'cancelled'` is deleted from the query.
   - Surviving mutation: remove the cancelled predicate.
   - Smallest fix: assert on the SQL text and values passed to `db.query`. Better, run the query against a real or ephemeral Postgres with cancelled rows.

5. MEDIUM, test gaps: none of the following has a test.
   - R1 anonymous 401 (only 403 is tested).
   - R2 tenant scoping (`values[0]` equals `req.user.tenantId`).
   - R4 inclusive `to`.
   - R5 `X-Has-More` true and false, and the offset math `(page-1)*size`.
   - The 400 branches (bad date, `from > to`).
   - CR/LF escaping.
   - SQL injection through `q`.
   - Sort whitelist fallback.
   - Mutations that survive: change `tenantId` to a constant, flip `hasMore`, break `from > to`, drop the `+1` in `size + 1`. Items 1 to 3 all slip through this suite.

6. MEDIUM, hardening recommendation: CSV formula injection.
   - Evidence: `note` and `email` are customer-controlled and written verbatim (`ordersExport.js:135`).
   - Reproduction: a note `=HYPERLINK("http://evil","x")` becomes a live formula when staff open the file in Excel.
   - Precondition: a back-office user opens the export in a spreadsheet.
   - Smallest fix: prefix cells starting with `= + - @ \t \r` with `'`, or document and accept the risk. This is OWASP guidance, not an RFC 4180 requirement.

NICE TO HAVE

7. LOW, potential: the page number is not bounded.
   - Evidence: `ordersExport.js:113` and `exportQuery.js:82`. `page=1e20` or similar gives an offset that Postgres rejects as out of range (unconfirmed, depends on the pg serialisation). The result is a 500 through the Express 5 error middleware instead of a 400. `parseInt('2abc')` also quietly gives 2.
   - Smallest fix: cap `page` (for example 100000) or return 400.

8. LOW, hardening: `ILIKE` wildcards `%` and `_` in `q` are not escaped. Once item 1 is fixed, a user's `%` still matches everything. Escape them in the same fix.

9. LOW, maintainability: layer leakage. `page` is parsed inline in the route (`ordersExport.js:113`) while `clampPageSize` lives in `exportQuery.js`, so the two parse rules differ. Moving `parsePage` next to `clampPageSize` is enough.

10. LOW, hardening: no `Cache-Control: no-store` on a PII export, and no audit log of who exported what.

Simplicity: the structure is proportionate and I found no unnecessary abstraction. The `Map` whitelist and the `size + 1` has-more probe are sound, and I recommend no simplification.

DECISIONS: I rated item 1 Critical because it needs only an ordinary admin account and breaks the multi-tenant boundary. This is static analysis only, not exploit execution. Items 2 and 3 are High because they directly violate stated requirements and produce silently wrong data.

NEXT_ACTION: Fix items 1 to 3 (parameterise `q`, make the `to` bound exclusive of the next day, extend the escape regex to CR and LF), and add the tests in items 4 and 5 so each defect fails before the fix. Then re-review.
