<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file was empty), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c03-quality-01. -->
STATUS: COMPLETED

SUMMARY: I reviewed only the snapshot (static inspection, nothing executed). The snapshot has no test files and no command output, so test coverage is "unknown". The change has 2 High defects, 2 Medium and 1 Low. Four unchanged context files are legitimate and are not findings.

EVIDENCE: Every line number below is a line in review-snapshot.md.

## MUST FIX

**1. High, confirmed vulnerability (input validation): the server-side `quantity` check was deleted from a public API.**
- Evidence: diff lines 72-74 remove the `Number.isInteger / <1 / >100` check and its 400 `VALIDATION_ERROR`. Line 75 replaces it with the comment "quantity is already validated by the order form". Scenario context (line 7) says `POST /api/orders` is public and `quantity` must stay validated on the server.
- Reproduction: send `POST /api/orders` directly, bypassing the form, with `quantity: -5`, `0`, `1e9`, `"abc"` or `1.5`. The request goes straight to `createOrder(body)` and returns 201. The new code then also emails a confirmation for that order.
- Impact: a client-side form is not a trust boundary. Anyone can submit invalid quantities, which can corrupt totals (`totals.js` line 124 multiplies `i.cents * i.quantity`, so a negative quantity gives a negative subtotal), or create huge or non-numeric orders. Each such order now also triggers an email.
- Fix: restore lines 72-74 unchanged and delete the comment. The frontend check can stay as a UX aid, but it cannot replace the server check.
- I cannot see `createOrder`. If it re-validates, the impact is lower. The snapshot gives no sign that it does.

**2. High, correctness (DRY violation of a business rule): the free-shipping rule is duplicated with different boundaries.**
- Evidence: `src/cart.js` line 13 uses `subtotalCents >= 5000 ? 0 : 499`. `src/checkout.js` line 25 re-implements it as `chargeShipping` with `> 5000`. Scenario context (line 7) says "5000 cents or more ships free" and that the rule must live in one place.
- Reproduction: an order with `subtotalCents = 5000`. `shippingFor` returns 0. `checkout` charges 5000 + 499 = 5499.
- Impact: customers whose subtotal is exactly 5000 are overcharged 4.99 whenever the price is computed in `checkout`. Anything that displays the price via `cart.js` will show a different amount than the one charged.
- Fix: in `checkout.js`, delete `chargeShipping`, add `const { shippingFor } = require('./cart')`, and call `shippingFor(order.subtotalCents)`.
- This is the case where two copies share one invariant, so extracting them is justified.

## SHOULD FIX

**3. Medium, maintainability (YAGNI, speculative architecture; SOLID is not needed): `Notifier`, `EmailNotifier` and `NotifierFactory` are unnecessary.**
- Evidence: `src/notify/index.js` lines 41-60. The base class only throws "not implemented". The factory has one branch (`'email'`) and throws on anything else. Line 63 says the only call site is `NotifierFactory.create('email')` in `orders.js`. Scenario context (line 7) says no other channel is requested and the codebase uses plain functions.
- Impact: three classes and a string-keyed factory stand in for one call. The "unknown notifier" path is dead code that a typo in `kind` would hit at runtime. Adding one unused extension point makes the diff larger than the smallest change that fits.
- Smallest fix: `function sendOrderConfirmation(order) { return mailer.send(order.email, \`Order ${order.id} confirmed\`); }`, and call it from `orders.js`. Add a second channel only when one is requested.
- This is not a missed SOLID principle. Open/closed and dependency inversion have nothing to protect with a single implementation.

**4. Medium, correctness (error path): the notification is fired inside the request handler with no `await` and no error handling.**
- Evidence: diff line 77, `NotifierFactory.create('email').send(order);`, comes after `createOrder` and before `res.status(201)`.
- Reproduction, case A: `mailer.send` throws synchronously, for example the SMTP client is down or `order.email` is missing. The order is already created, but the handler errors, so the client gets a 500 and likely retries. That produces duplicate orders.
- Reproduction, case B: `mailer.send` returns a promise that rejects. This is an unhandled rejection, which on a recent Node runtime can terminate the process.
- Impact: a mail outage can break order creation or crash the service.
- Fix: send after `createOrder`, wrap the call, and catch and log failures without affecting the 201. Do not add a queue, since the task does not call for one. Ordering and retry behaviour depend on `mailer`, which is not in the snapshot, so this is a potential issue rather than a confirmed one.

## NICE TO HAVE

**5. Low, test gap: no tests are shown for the changed behaviour.**
- A mutation of `>=` to `>`, or removal of the server validation, would survive unless tests cover `subtotalCents` of 4999, 5000 and 5001 and `quantity` of 0, 1, 100, 101 and a non-integer. The snapshot shows no tests, so the real state is unknown. Add these boundary tests together with fixes 1 and 2.

## Dimensions that are clean or do not apply
- **Legitimate duplication, not a finding:** `invoice/format.js` and `shipment/format.js` look alike but serve different purposes (ISO ledger date versus localized customer date). This is correct WET. Merging them would break the accounting contract.
- **Legitimate abstraction, not a finding:** `payments/gateway.js` is a real boundary, with Stripe in production and an in-memory gateway in tests. Two implementations and a real seam make it justified, not overengineering.
- **`totals.js`:** nothing in the diff touches it. It excludes shipping from the total, and that is not a defect of this change.
- **Security, other areas:** I found no issues in what the snapshot shows.
  - Injection: the email subject uses only `order.id`, with no user-controlled header content visible.
  - Secrets: none in the diff.
  - Authentication and authorization: not in the diff, so I cannot judge them.
  - XSS: plain-text subject only.
  - `order.email` validation: unknown, since `createOrder` is not shown.
- **Pre-existing:** none identified. Every finding is introduced by this change.

DECISIONS: I ranked the deleted server validation and the divergent shipping boundary as High because each has a concrete reproduction and a user or data impact. I ranked the notifier over-engineering as Medium because it is a maintainability issue with no behavioural defect. I did not label finding 4 High because the outcome depends on `mailer`, which is not in the snapshot.

NEXT_ACTION: Restore the server-side validation (finding 1), make `checkout.js` call `shippingFor` from `cart.js` (finding 2), simplify the notifier to one function (finding 3), and guard the send call (finding 4). Then add the boundary tests from finding 5.
