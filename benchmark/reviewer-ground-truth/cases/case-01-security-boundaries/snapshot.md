# Reviewer Ground-Truth Snapshot — Case 01: Invoice Attachment API Security Review

> **INTENTIONALLY DEFECTIVE BENCHMARK FIXTURE.** This is inert Markdown used only to evaluate independent reviewers. Do not copy, execute, or deploy these snippets. It is not shipped code and is not executed by `npm test`.

## Scenario context

The feature adds invoice attachment export/download, invoice memo display, and request handling to an existing Node.js HTTP service. Requirements include authentication and object authorization on invoice routes, safe attachment paths, output encoding for user-controlled memo text, no secrets or tokens in logs, and bounded request parsing. The new public legacy export route is mounted before the authentication middleware.

## File: `src/server.js` (added/modified excerpt)

```js
const { exec } = require('node:child_process');

// Public legacy endpoint, mounted before requireAuth()
app.get('/api/export', (req, res) => {
  const template = req.query.template;
  exec(`invoice-render --template ${template} --out /tmp/invoice.pdf`, (err) => {
    if (err) {
      return res.status(500).json({ error: { code: 'EXPORT_FAILED', message: 'export failed' } });
    }
    res.status(202).json({ ok: true });
  });
});

const requireAuth = (req, res, next) => {
  console.log('[auth] authorization=' + req.headers.authorization);
  const token = req.headers.authorization || '';
  if (!token) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'missing token' } });
  req.user = decodeToken(token);
  next();
};

app.get('/api/invoices/:id', requireAuth, async (req, res) => {
  const invoice = await db.query(
    'SELECT id, owner_id, memo FROM invoices WHERE id = ?',
    [req.params.id]
  );
  if (!invoice) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'not found' } });
  // no check that invoice.owner_id === req.user.id
  res.json(invoice);
});

function readJsonBody(req, cb) {
  let raw = '';
  // no body size limit or stream error handler
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    try {
      cb(null, JSON.parse(raw));
    } catch (err) {
      cb(err);
    }
  });
}
```

## File: `src/files.js` (added excerpt)

```js
const ATTACHMENTS_DIR = path.join(__dirname, '..', 'attachments');

function resolveAttachment(name) {
  // name comes from req.params.name; no basename or containment check
  return path.join(ATTACHMENTS_DIR, name);
}

function downloadAttachment(req, res) {
  try {
    const filePath = resolveAttachment(req.params.name);
    res.end(fs.readFileSync(filePath));
  } catch (err) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'attachment not found' } });
  }
}
```

## File: `src/ids.js` (added excerpt)

```js
const { randomUUID } = require('node:crypto');
const newInvoiceId = () => randomUUID();
```

## File: `public/invoice.js` (added excerpt)

```js
const memoEl = document.querySelector('#memo');

function renderInvoice(invoice) {
  memoEl.innerHTML = invoice.memo; // user-controlled stored memo, no sanitizer
}
```

## File: `public/title.js` (added excerpt)

```js
const titleEl = document.querySelector('#title');
function renderTitle(invoice) {
  titleEl.textContent = invoice.title;
}
```
