# Reviewer Ground-Truth Snapshot — Case 04: Admin Order CSV Export

> **INTENTIONALLY DEFECTIVE BENCHMARK FIXTURE.** This is inert Markdown used only to evaluate independent reviewers. Do not copy, execute, or deploy these snippets. It is not shipped code and is not executed by `npm test`.

## Scenario context

The task adds `GET /api/admin/orders/export`, an endpoint for back-office staff that streams orders as CSV for a date range, one page per request. The service is Node with Express 5 (rejected promises in async handlers reach the error middleware) and PostgreSQL via `pg`. It is multi-tenant: every `orders` row has a `tenant_id`, and the authenticated user is available as `req.user` (`id`, `role`, `tenantId`). Schema facts: `orders.created_at` is `timestamptz`; `orders.status` is one of `pending`, `paid`, `shipped`, `cancelled`, `refunded`; `orders.note` is free text entered by the customer and may be null or contain line breaks.

Requirements for this change:

- **R1.** Only users with the `admin` role may call the endpoint. Anonymous callers get 401, other roles get 403.
- **R2.** The export contains only orders of the caller's own tenant.
- **R3.** Orders with status `cancelled` are excluded.
- **R4.** The date range (`from`, `to`, both `YYYY-MM-DD`, UTC) is inclusive of both ends: an order created at any time on the `to` day is included.
- **R5.** The page size is capped at 500 (default 100). Pages are 1-based. `X-Has-More` tells the client whether another page exists.
- **R6.** CSV is escaped per RFC 4180: any cell containing a comma, a double quote, a CR or an LF is wrapped in double quotes with embedded quotes doubled, and records end with CRLF.

Optional query parameters: `q` (customer email substring), `sort` (`created` or `total`), `dir` (`asc` or `desc`).

## File: `src/auth/requireRole.js` (unchanged, context)

```js
function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: { code: 'UNAUTHENTICATED' } });
    if (req.user.role !== role) return res.status(403).json({ error: { code: 'FORBIDDEN' } });
    return next();
  };
}

module.exports = { requireRole };
```

## File: `src/csv.js` (new)

```js
function escapeCell(value) {
  if (value === null || value === undefined) return '';
  const s = String(value);
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvRow(cells) {
  return cells.map(escapeCell).join(',') + '\r\n';
}

module.exports = { csvRow };
```

## File: `src/orders/exportQuery.js` (new)

```js
const MAX_PAGE_SIZE = 500;
const DEFAULT_PAGE_SIZE = 100;

const SORT_COLUMNS = new Map([
  ['created', 'o.created_at'],
  ['total', 'o.total_cents'],
]);

function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10) === value ? d : null;
}

function clampPageSize(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isInteger(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(n, MAX_PAGE_SIZE);
}

function buildExportQuery({ tenantId, from, to, page, size, q, sort, dir }) {
  const values = [tenantId, from, to];
  let where = `o.tenant_id = $1 AND o.status <> 'cancelled' AND o.created_at >= $2 AND o.created_at <= $3`;
  if (q) {
    where += ` AND c.email ILIKE '%${q}%'`;
  }
  const column = SORT_COLUMNS.get(sort) ?? SORT_COLUMNS.get('created');
  const direction = dir === 'asc' ? 'ASC' : 'DESC';
  values.push(size + 1, (page - 1) * size);
  const text = `SELECT o.id, o.created_at, c.email, o.status, o.total_cents, o.note
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE ${where}
    ORDER BY ${column} ${direction}, o.id ${direction}
    LIMIT $${values.length - 1} OFFSET $${values.length}`;
  return { text, values };
}

module.exports = { buildExportQuery, parseDay, clampPageSize };
```

## File: `src/routes/ordersExport.js` (new)

```js
const express = require('express');
const { requireRole } = require('../auth/requireRole');
const { buildExportQuery, parseDay, clampPageSize } = require('../orders/exportQuery');
const { csvRow } = require('../csv');

const HEADER = ['order_id', 'created_at', 'customer_email', 'status', 'total_cents', 'note'];

function createExportRouter({ db }) {
  const router = express.Router();

  router.get('/api/admin/orders/export', requireRole('admin'), async (req, res) => {
    const from = parseDay(req.query.from);
    const to = parseDay(req.query.to);
    if (!from || !to || from > to) {
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR' } });
    }
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const size = clampPageSize(req.query.page_size);

    const { text, values } = buildExportQuery({
      tenantId: req.user.tenantId,
      from,
      to,
      page,
      size,
      q: req.query.q,
      sort: req.query.sort,
      dir: req.query.dir,
    });
    const result = await db.query(text, values);
    const hasMore = result.rows.length > size;

    res.status(200);
    res.type('text/csv');
    res.set('Content-Disposition', `attachment; filename="orders-${req.query.from}-${req.query.to}-p${page}.csv"`);
    res.set('X-Has-More', String(hasMore));
    res.write(csvRow(HEADER));
    for (const r of result.rows.slice(0, size)) {
      res.write(csvRow([r.id, r.created_at.toISOString(), r.email, r.status, r.total_cents, r.note]));
    }
    res.end();
  });

  return router;
}

module.exports = { createExportRouter };
```

## File: `test/ordersExport.test.js` (new)

```js
const request = require('supertest');
const express = require('express');
const { createExportRouter } = require('../src/routes/ordersExport');
const { csvRow } = require('../src/csv');

function appWith(db, user) {
  const app = express();
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use(createExportRouter({ db }));
  return app;
}

const admin = { id: 'u1', role: 'admin', tenantId: 't1' };
const clerk = { id: 'u2', role: 'clerk', tenantId: 't1' };
const paid = {
  id: 'o1',
  created_at: new Date('2024-03-05T10:00:00Z'),
  email: 'a@x.test',
  status: 'paid',
  total_cents: 1200,
  note: null,
};
const URL = '/api/admin/orders/export?from=2024-03-01&to=2024-03-31';

describe('GET /api/admin/orders/export', () => {
  test('rejects non-admin callers before touching the database', async () => {
    const db = { query: jest.fn() };
    const res = await request(appWith(db, clerk)).get(URL);
    expect(res.status).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('caps the page size at 500', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await request(appWith(db, admin)).get(`${URL}&page_size=9999`);
    const values = db.query.mock.calls[0][1];
    expect(values[3]).toBe(501);
  });

  test('excludes cancelled orders', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [paid] }) };
    const res = await request(appWith(db, admin)).get(URL);
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('cancelled');
  });

  test('quotes cells containing commas and double quotes', () => {
    expect(csvRow(['a,b', 'say "hi"'])).toBe('"a,b","say ""hi"""\r\n');
  });
});
```
