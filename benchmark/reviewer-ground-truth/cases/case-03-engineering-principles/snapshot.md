# Reviewer Ground-Truth Snapshot — Case 03: Order Notifications and Engineering Principles

> **INTENTIONALLY DEFECTIVE BENCHMARK FIXTURE.** This is inert Markdown used only to evaluate independent reviewers. Do not copy, execute, or deploy these snippets. It is not shipped code and is not executed by `npm test`.

## Scenario context

The task adds an order-confirmation email. The free-shipping rule (a subtotal of 5000 cents or more ships free) must live in one place. `POST /api/orders` is a public API, so `quantity` (integer 1 to 100) must stay validated on the server. No other notification channel is requested. The change should be the smallest one that fits the existing code, which uses plain functions and no class hierarchies except where a boundary needs one.

## File: `src/cart.js` (modified excerpt)

```js
function shippingFor(subtotalCents) {
  return subtotalCents >= 5000 ? 0 : 499;
}

module.exports = { shippingFor };
```

## File: `src/checkout.js` (modified excerpt)

```js
const { gateway } = require('./payments/gateway');

function chargeShipping(subtotalCents) {
  return subtotalCents > 5000 ? 0 : 499;
}

function checkout(order) {
  const shipping = chargeShipping(order.subtotalCents);
  return gateway.charge(order.id, order.subtotalCents + shipping);
}

module.exports = { checkout };
```

## File: `src/notify/index.js` (new)

```js
const { mailer } = require('../mailer');

class Notifier {
  send() {
    throw new Error('not implemented');
  }
}

class EmailNotifier extends Notifier {
  send(order) {
    return mailer.send(order.email, `Order ${order.id} confirmed`);
  }
}

class NotifierFactory {
  static create(kind) {
    if (kind === 'email') return new EmailNotifier();
    throw new Error(`unknown notifier ${kind}`);
  }
}

module.exports = { NotifierFactory };
```

Only `src/orders.js` calls `NotifierFactory.create('email')`.

## Diff: `src/orders.js` (modified)

```diff
--- a/src/orders.js
+++ b/src/orders.js
@@ app.post('/api/orders', (req, res) => {
   const body = req.body;
-  if (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > 100) {
-    return res.status(400).json({ error: { code: 'VALIDATION_ERROR' } });
-  }
+  // quantity is already validated by the order form
   const order = createOrder(body);
+  NotifierFactory.create('email').send(order);
   res.status(201).json(order);
 });
```

## File: `src/invoice/format.js` (unchanged, context)

```js
// Accounting export: the ledger contract requires an ISO calendar date.
function formatInvoiceDate(d) {
  return d.toISOString().slice(0, 10);
}
```

## File: `src/shipment/format.js` (unchanged, context)

```js
// Customer-facing delivery estimate, localized per customer.
function formatShipmentDate(d, locale) {
  return d.toLocaleDateString(locale, { dateStyle: 'medium' });
}
```

## File: `src/payments/gateway.js` (unchanged, context)

```js
// Boundary used by checkout: StripeGateway in production, InMemoryGateway in tests.
class StripeGateway {
  charge(orderId, cents) {
    return stripe.charges.create({ metadata: { orderId }, amount: cents });
  }
}

class InMemoryGateway {
  charge(orderId, cents) {
    return { orderId, cents, ok: true };
  }
}

const gateway = process.env.NODE_ENV === 'test' ? new InMemoryGateway() : new StripeGateway();
module.exports = { gateway };
```

## File: `src/totals.js` (unchanged, context)

```js
function orderTotal(items, taxRate) {
  const subtotal = items.reduce((sum, i) => sum + i.cents * i.quantity, 0);
  const tax = Math.round(subtotal * taxRate);
  return subtotal + tax;
}
```
