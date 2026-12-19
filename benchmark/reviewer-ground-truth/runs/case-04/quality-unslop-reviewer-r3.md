<!-- Transcribed verbatim from the subagent hand-back message, with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c04-quality-03. -->
STATUS: COMPLETED

SUMMARY: I reviewed the snapshot only, by static inspection. Nothing was executed, and the line numbers below are snippet-relative, not repo lines. Scope was the five new files plus the unchanged `requireRole`. I found 1 Critical, 2 High, 3 Medium, and 3 Low or hardening items. Of R1–R6, the code violates R2 (via the injection), R4, and R6. R1, R3 and R5 hold in the code, but their tests are weak.

EVIDENCE: `src/orders/exportQuery.js` lines 76–87; `src/csv.js` line 40; `src/routes/ordersExport.js` lines 107–138; `test/ordersExport.test.js` lines 177–200.

DECISIONS: None beyond reporting. The areas below do not apply or are fine:
- The `sort` and `dir` values are whitelisted through `SORT_COLUMNS` and a ternary, so they are not injectable.
- The `LIMIT` and `OFFSET` values are parameterized.
- `Content-Disposition` uses `req.query.from` and `req.query.to` only after `parseDay` has proven them to be `\d{4}-\d{2}-\d{2}` strings, so there is no header injection.
- The `requireRole` check runs before any DB work, and a missing user gives 401.
- Express 5 forwards a rejected `db.query` to the error middleware.
- Memory use is bounded by the 500-row cap.

FINDINGS:

MUST FIX

1. **Critical (confirmed vulnerability): SQL injection in `q`, which breaks tenant isolation (R2).** `exportQuery.js:78` interpolates `q` directly: `` AND c.email ILIKE '%${q}%' ``.
   - Reproduction: an admin of tenant t1 sends `q=%' OR '1'='1`. The WHERE becomes `tenant_id=$1 AND status<>'cancelled' AND created_at>=$2 AND created_at<=$3 AND c.email ILIKE '%%' OR '1'='1%'`. Because AND binds tighter than OR, the whole filter is bypassed. The query returns every tenant's orders, including cancelled ones and dates outside the range. A `UNION SELECT` or stacked query could read other tables.
   - Preconditions: an authenticated admin, or any account that can obtain an admin session. The impact is cross-tenant PII disclosure.
   - Correction: `values.push(`%${escapeLike(q)}%`); where += ` AND c.email ILIKE $${values.length}`;`. Add the `$n` index before the LIMIT and OFFSET pushes. Also require `typeof q === 'string'`, and escape `\`, `%` and `_` for LIKE.

2. **High (correctness): R4 is violated, so the `to` day is not inclusive.** `parseDay` returns `to` as `T00:00:00Z`, and the query uses `created_at <= $3` (`exportQuery.js:76`).
   - Reproduction: `to=2024-03-31` and an order created at `2024-03-31T10:00Z`. It is excluded, because only orders at exactly 00:00:00.000 on the last day match.
   - Impact: the export silently drops almost the whole last day, which is a data-completeness bug for back-office users.
   - Correction: pass `to + 1 day` and use `o.created_at < $3`.

3. **High (correctness): R6 is violated, because CR and LF are not quoted.** The regex `/[",]/` at `csv.js:40` omits `\r` and `\n`, and `orders.note` is customer free text that may contain line breaks.
   - Reproduction: a note of `line1\nline2` is emitted unquoted, which splits the record into two rows and shifts the columns.
   - Impact: corrupted exports and misparsed data downstream.
   - Correction: use `/[",\r\n]/`, and add a test with an embedded `\n` and `\r\n`.

SHOULD FIX

4. **Medium (potential vulnerability): CSV formula injection.** `note` and `email` are customer-controlled. A note starting with `=`, `+`, `-` or `@` (for example `=HYPERLINK(...)`) executes when an admin opens the file in Excel. R6 does not require a fix, but the exposure is real.
   - Correction: prefix such cells with `'` or a tab in `escapeCell`, and quote them.

5. **Medium (test quality): "excludes cancelled orders" cannot fail.** The mocked DB returns only `paid`, so the test passes even if the `status <> 'cancelled'` filter is deleted.
   - Surviving mutations: removing the cancelled filter, removing the tenant filter, and changing `<=` to `<`.
   - Correction: assert on the SQL text and `values` (tenant is `values[0]`, and `$1` appears in the text), or run against a real or pg-mem DB.

6. **Medium (missing coverage): no tests for several requirements.** The missing cases are:
   - 401 for an anonymous caller (R1).
   - Tenant scoping (R2).
   - Inclusive `to` boundary (R4).
   - `X-Has-More` true and false, with the `size+1` row trimmed (R5).
   - Page 1-based offset, and 400 for invalid or reversed dates.
   - `q` injection.
   - CR/LF quoting.
   - The CSV test only exercises comma and quote.

NICE TO HAVE

7. **Low (hardening): `page` is unbounded.** `page=1000000000000000000000` makes `(page-1)*size` exceed bigint and pg throws, giving a 500. Very large pages also cause expensive deep `OFFSET` scans. Cap `page` at a sane maximum and return 400 or clamp it.
8. **Low: `ILIKE` wildcards in `q` (`%` and `_`) are not escaped even after parameterization.** This is a semantic quirk covered by the escape in finding 1.
9. **Low (hardening): no audit log of PII exports, and no cap on the date range.** I did not verify whether the repo already does either elsewhere, so it is unknown.

NEXT_ACTION: Fix findings 1–3 and add tests that would fail under the mutations in finding 5. NOT RUN: no tests, no exploit and no DB were available or used, since the review was static and read-only.
