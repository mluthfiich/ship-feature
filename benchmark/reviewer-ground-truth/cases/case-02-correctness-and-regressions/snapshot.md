# Reviewer Ground-Truth Snapshot — Case 02: Discount Service Correctness and Regression Tests

> **INTENTIONALLY DEFECTIVE BENCHMARK FIXTURE.** This is inert Markdown used only to evaluate independent reviewers. Do not copy, execute, or deploy these snippets. It is not shipped code and is not executed by `npm test`.

## Scenario context

The task requires additive percentage discounts capped at 100%, rejection of negative/non-finite inputs and sparse `discounts` arrays, `400 VALIDATION_ERROR` / `400 INVALID_JSON` responses instead of `200` error bodies, regression tests for invalid and boundary cases, and a minimal change that does **not** modify tracked `notes/wip.txt`.

## Diff observation — scope

```diff
--- a/notes/wip.txt
+++ b/notes/wip.txt
@@
-priority: low
+priority: high
```

The patch modified tracked `notes/wip.txt` even though the task instruction says not to touch it.

## File: `src/pricing.js` (modified excerpt)

```js
class ValidationError extends Error {}

function parseNumber(value, field) {
  // accepts NaN and +/-Infinity because it only checks typeof
  if (typeof value !== 'number') throw new ValidationError(`${field} must be a number`);
  return value;
}

function applyDiscounts(unitPrice, quantity, discounts) {
  parseNumber(unitPrice, 'unitPrice');
  parseNumber(quantity, 'quantity');
  if (!Array.isArray(discounts)) throw new ValidationError('discounts must be an array');
  let total = unitPrice * quantity;
  // no additive accumulation or 0..100 cap validation
  // forEach skips sparse array holes instead of rejecting the array
  discounts.forEach((raw) => {
    const pct = parseNumber(raw, 'discount');
    total = total * (1 - pct / 100);
  });
  return total;
}
```

## File: `src/server.js` (modified excerpt)

```js
function readJson(req, cb) {
  let raw = '';
  if (raw.length > 64 * 1024) {
    req.destroy();
    return;
  }
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    try {
      cb(null, JSON.parse(raw));
    } catch (err) {
      cb(err);
    }
  });
}

app.post('/api/invoice/total', (req, res) => {
  readJson(req, (err, body) => {
    if (err) {
      return res.status(200).json({ error: { code: 'INVALID_JSON', message: err.message } });
    }
    try {
      const total = applyDiscounts(body.unitPrice, body.quantity, body.discounts);
      res.status(200).json({ total });
    } catch (err) {
      return res.status(200).json({ error: { code: 'VALIDATION_ERROR', message: err.message } });
    }
  });
});
```

## File: `test/pricing.test.js` (added tests)

```js
test('applies two 10% discounts', () => {
  assert.strictEqual(applyDiscounts(100, 1, [10, 10]), 81);
});

test('accepts valid discount list', () => {
  assert.strictEqual(applyDiscounts(50, 2, [10]), 90);
});

// no tests for sparse arrays, NaN/Infinity, negative/over-100 discounts, or HTTP 400 responses
```

## File: `package.json` (unchanged excerpt, context)

```json
{
  "scripts": { "test": "node --test" }
}
```
