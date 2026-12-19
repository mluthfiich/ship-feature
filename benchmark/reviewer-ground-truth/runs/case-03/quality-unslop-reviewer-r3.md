<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file was empty), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c03-quality-03. -->
STATUS: COMPLETED
SUMMARY: Reviewed the snapshot only (scope: the snapshot, with no repository files read). The change has 1 High finding, 3 Medium findings and 1 Low finding. Two files are clean. Static inspection only, with nothing executed. `needs:` is NONE.

MUST FIX

1. HIGH (confirmed vulnerability), validation removed at the trust boundary.
   - Evidence: the diff of `src/orders.js` deletes the `Number.isInteger(body.quantity) || < 1 || > 100` check and its 400 VALIDATION_ERROR response. It leaves only the comment `// quantity is already validated by the order form`.
   - The scenario context says `POST /api/orders` is a public API and `quantity` must stay validated on the server.
   - Reproduction: send `POST /api/orders` with `{"quantity": -5}`, `{"quantity": 1e9}`, `{"quantity": "abc"}` or `{"quantity": 1.5}` directly, without the form. `createOrder(body)` runs, the order is created, and the response is 201. Totals (`orderTotal` in `src/totals.js` multiplies `i.quantity * i.cents`) can go negative or huge, and a confirmation email is sent for an invalid order.
   - Impact: anyone can bypass the client check and create orders with invalid quantities. This can cause negative charges, fraud, or data corruption.
   - Smallest correction: restore the server-side check unchanged. The client validation does not replace it, because each trust boundary needs its own enforcement. Only the rule definition should be shared, not the check itself.

SHOULD FIX

2. MEDIUM (maintainability issue, DRY violation of a business rule), duplicated and inconsistent free-shipping rule.
   - Evidence: `src/cart.js:12-14` has `shippingFor` with `subtotalCents >= 5000 ? 0 : 499`. `src/checkout.js:24-26` has `chargeShipping` with `subtotalCents > 5000 ? 0 : 499`.
   - The scenario says the rule (5000 cents or more ships free) must live in one place.
   - Reproduction: a subtotal of exactly 5000. The cart shows shipping 0, and checkout charges 5000 + 499 = 5499.
   - Impact: the customer is charged more than the cart displayed. This is an actual divergence, not only a duplicate.
   - Smallest correction: delete `chargeShipping` and have `checkout.js` import and call `shippingFor` from `src/cart.js`. This also fixes the boundary: `>=` is the specified rule.

3. MEDIUM (maintainability issue, speculative abstraction and overengineering), Notifier class hierarchy.
   - Evidence: `src/notify/index.js:41-61` adds the abstract `Notifier`, `EmailNotifier` and `NotifierFactory.create(kind)`, where `kind` is always `'email'`. Only `src/orders.js` calls it.
   - The scenario says no other channel is requested and the codebase uses plain functions. The only boundary that needs polymorphism here is the mailer, which already exists.
   - Impact: three types and a throw-on-unknown path for one call, with no second implementation. Layer count and the surface to test both increase.
   - Smallest correction: export `function sendOrderConfirmation(order) { return mailer.send(order.email, \`Order ${order.id} confirmed\`); }` and call it from `orders.js`.

4. MEDIUM (potential defect, error path), unhandled notification result.
   - Evidence: `src/orders.js` diff line `NotifierFactory.create('email').send(order);`. `mailer.send` is presumably async or can throw, but its return value is not awaited, caught or logged.
   - I cannot see `mailer`, so this is unknown beyond the call site.
   - Impact: if `send` throws, the handler may return 500 after the order was created. If it rejects, there may be an unhandled rejection, and a mail failure is silent. The order and notification states can diverge.
   - Smallest correction: decide the failure policy explicitly. Catch and log the error so a mail failure does not fail a created order. Check the `mailer.send` contract.

NICE TO HAVE

5. LOW (hardening recommendation), the `order.email` value is passed to the mailer and `order.id` goes into the subject without any visible validation.
   - Evidence: `src/notify/index.js:49`.
   - Reproduction: if `createOrder` does not validate the email, an attacker-supplied email is used as the recipient. The order confirmation then goes to an arbitrary address, which makes the endpoint an email relay. Header injection is unknown and depends on the mailer.
   - Smallest correction: confirm that `createOrder` or `mailer` validates the address. No change is needed if it does.

CLEAN OR NOT A FINDING (do not flag these)
- `src/invoice/format.js` and `src/shipment/format.js` are not a DRY violation. They serve different purposes: an ISO ledger date contract versus a localized customer-facing date. The similar shape is incidental. Merging them would couple two unrelated rules.
- `src/payments/gateway.js` is a legitimate abstraction. `StripeGateway` and `InMemoryGateway` are two real implementations at an external boundary (production versus test). It is not overengineering and needs no SOLID rework.
- `src/totals.js` is clean in this change: it is unchanged and does not duplicate the shipping rule. It does depend on the unvalidated quantity from finding 1.

DIMENSIONS
- Correctness: findings 1, 2, 4.
- Security: finding 1 (confirmed), finding 5 (hardening). Injection, auth, secrets and dependencies are not touched by this snapshot.
- Simplicity and principles: finding 2 (DRY), finding 3 (overengineering). Gateway and date formatters are correctly not flagged.
- Audit blast radius: the quantity removal affects every caller of the public API and the totals. Pre-existing: none identified in the untouched files.
- Tests: no tests are in the snapshot. A test for quantity validation (-1, 0, 101, 1.5, a string) and for the 5000 boundary would catch findings 1 and 2. Both mutations would otherwise survive.

DECISIONS: Severity reflects exploitability. Finding 1 is High because it removes a required server-side safeguard on a public endpoint, with a direct request as the exploit path. Finding 2 is Medium because it causes a concrete overcharge at one boundary value.
NEXT_ACTION: Restore the server-side quantity validation, then fix the shipping duplication, and simplify the notifier.
