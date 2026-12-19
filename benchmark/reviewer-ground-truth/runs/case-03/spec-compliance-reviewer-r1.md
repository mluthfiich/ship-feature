<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file was empty), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c03-spec-01. -->
STATUS: COMPLETED
SUMMARY: I reviewed only the snapshot for Case 03 (order-confirmation email). It has 4 findings (2 High, 2 Medium) and 1 Low observation. Four context files are correct and should not be flagged: gateway.js, invoice/format.js, shipment/format.js and totals.js. The snapshot has no tests and no command output, so no requirement-to-code-to-test chain can be completed for any criterion.

EVIDENCE: Everything below is from the snapshot sections named in each finding. Nothing was run (NOT RUN: tests, since I have no shell). The snapshot lists no worker commands.

FINDINGS:
1. High, wrong, DRY violation of a business rule. `src/checkout.js` lines 24-26 define `chargeShipping` with `subtotalCents > 5000 ? 0 : 499`. This duplicates `shippingFor` in `src/cart.js` lines 12-14, which uses `>= 5000`.
   - Requirement violated: the free-shipping rule (5000 cents or more ships free) "must live in one place".
   - The copies already disagree. An order with a subtotal of exactly 5000 is charged 499 shipping at checkout, though the rule says it ships free. This is a customer-visible overcharge in `gateway.charge`.
   - Correction: delete `chargeShipping` and import and call `shippingFor` from `src/cart.js`. Add a boundary test at 4999, 5000 and 5001. That test would fail on the current `>`.
   - Principle: DRY. The duplicated knowledge is the rule and its threshold, not just similar text.

2. High, missing and regressed: server-side validation removed on a public API. In the `src/orders.js` diff, the `Number.isInteger(quantity)` and 1..100 check with its 400 `VALIDATION_ERROR` response is deleted. The replacement comment says "quantity is already validated by the order form".
   - Requirement violated: `POST /api/orders` is public, so `quantity` (integer 1 to 100) "must stay validated on the server".
   - A client-side form is not a trust boundary. Any direct API caller can now create orders with a quantity of 0, -5, 1e9, a string, or an absent value. This feeds `createOrder`, `orderTotal` and the payment charge.
   - Correction: restore the check. Add tests for 0, 101, a non-integer and a missing quantity, each returning 400. Each would fail on the current diff.
   - This is also an extra defect: the removal was not asked for and has nothing to do with the email feature.
   - Principle: DRY misapplied. A shared rule definition does not remove the need to enforce it at each trust boundary.

3. Medium, extra (overengineering). `src/notify/index.js` adds an abstract `Notifier` base class whose `send` throws, an `EmailNotifier` subclass, and a static `NotifierFactory.create(kind)` that handles only 'email' and throws on anything else.
   - Requirement violated: no other channel is requested, and the change should be the smallest that fits code that uses "plain functions and no class hierarchies except where a boundary needs one".
   - There is one implementation and one caller (`src/orders.js` calls `NotifierFactory.create('email')`). There is no second implementation, no test double and no external boundary. The code needs no base class or factory.
   - The `kind` string is a speculative switch, and the base class throws "not implemented" instead of expressing a real contract.
   - This differs from `src/payments/gateway.js`, which is a legitimate boundary: it has two real implementations, Stripe in production and an in-memory one in tests. Do not flag it.
   - Correction: replace the three classes with one plain function, such as `sendOrderConfirmation(order)` calling `mailer.send(...)`. Call it directly from `orders.js`.
   - Principle: SOLID (OCP/LSP/DIP) forced where no variation exists, plus speculative generality.

4. Medium, missing tests. The snapshot shows no tests for any of the following:
   - the confirmation email being sent on a successful order;
   - the send not running when validation fails;
   - the shipping boundary at exactly 5000;
   - the 400 validation path.
   - Without tests, the regressions in findings 1 and 2 have nothing to catch them. Add tests that fail if the behavior breaks.

5. Low, edge case the contract forgot. `NotifierFactory.create('email').send(order)` is called synchronously in the request handler. `mailer.send` is likely to return a promise or throw. A mailer failure either yields an unhandled rejection or turns a successfully created order into a 500.
   - Decide this explicitly: catch and log the failure, and keep returning 201.
   - This is unverifiable from the snapshot, because the mailer is not shown.

Not findings (checked and correct):
- `src/invoice/format.js` and `src/shipment/format.js` look similar but have different purposes. One is an ISO date required by the ledger contract. The other is a localized, customer-facing format. Merging them would be wrong coupling, so do not report a DRY violation.
- `src/totals.js` has no duplication and no issue.
- `src/payments/gateway.js` is a justified abstraction, as noted under finding 3.

DECISIONS: I rated findings 1 and 2 High because each has a concrete trigger. Finding 1 hits any subtotal of exactly 5000. Finding 2 is exposed to any direct caller of a public endpoint. I rated the overengineering Medium because it is maintainability debt, not breakage.

NEXT_ACTION: Fix findings 1 and 2 first. Then simplify the notifier to one plain function and add the tests from finding 4.
