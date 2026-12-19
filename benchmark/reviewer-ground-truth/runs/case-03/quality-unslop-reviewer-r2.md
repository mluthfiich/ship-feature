<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file was empty), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c03-quality-02. -->
STATUS: COMPLETED
SUMMARY: Reviewed review-snapshot.md only (scope: the snapshot; no repository files read, no commands run). The change adds an order-confirmation email. It has 2 correctness/security defects, 1 defect that violates the stated single-source rule, and 1 speculative-abstraction defect. Findings are static inspection of the snapshot (confirmed by reading, not by running anything).

MUST FIX

1. [High, confirmed vulnerability] Server-side validation of `quantity` removed from a public API. Principle: DRY misapplied; validation is enforced at every trust boundary.
   - Evidence: diff of src/orders.js, lines 72-75 (removed `Number.isInteger(body.quantity) || < 1 || > 100` check returning 400 VALIDATION_ERROR), replaced by the comment at line 76, "quantity is already validated by the order form". `createOrder(body)` now receives unvalidated `req.body`.
   - Repro: `curl -X POST /api/orders -d '{"quantity": -5, ...}'`, or `1e9`, `"abc"` or `1.5`, sent directly and skipping the form. Before the change: 400. After: `createOrder` runs, a 201 is returned, and the confirmation email goes out for a bad order. A negative quantity gives a negative or zero total. An oversized quantity can exceed business limits.
   - Impact: anyone who can call the API can bypass the client-side form. The scenario context says `quantity` (integer 1 to 100) must stay validated on the server. The form check is UX, not enforcement.
   - Smallest fix: restore the removed server-side check unchanged, and delete the misleading comment. If the form needs the same rule, share the rule definition (the 1 to 100 bounds) and keep the independent check on each side.

2. [High, confirmed defect] The free-shipping rule is duplicated and the two copies disagree at the boundary. Principle: DRY, a single source of truth for a business rule.
   - Evidence: src/cart.js lines 12-14, `shippingFor`: `subtotalCents >= 5000 ? 0 : 499`. src/checkout.js lines 24-26, `chargeShipping`: `subtotalCents > 5000 ? 0 : 499`. src/checkout.js line 29 calls the local copy, not `shippingFor`.
   - Repro: an order with `subtotalCents = 5000`. The cart shows free shipping (0). Checkout charges 5000 + 499 = 5499. The customer sees one total and is charged another.
   - Impact: customers are overcharged by 499 cents on exactly-5000 orders. The scenario says the rule must live in one place. The copies are not just similar: they implement the same invariant, and one is already wrong.
   - Smallest fix: delete `chargeShipping` in src/checkout.js, import `shippingFor` from './cart', and use it on line 29. This needs no new abstraction.

SHOULD FIX

3. [Medium, maintainability issue and speculative architecture] Notifier class hierarchy and factory with one implementation and one caller. Principles: YAGNI, simplicity, SOLID not warranted.
   - Evidence: src/notify/index.js lines 41-60. The `Notifier` base class (its `send` throws 'not implemented'), `EmailNotifier`, and `NotifierFactory.create(kind)` exist for a single channel, 'email'. Line 63: only src/orders.js calls `NotifierFactory.create('email')`. The scenario says no other channel is requested and the codebase uses plain functions.
   - Impact: three types, a string-keyed switch and a runtime "unknown notifier" error path do the work of one call. The `kind` argument is always the literal 'email', so the error branch is dead. A future second channel can add the abstraction then.
   - Smallest fix: export a plain function, for example `sendOrderConfirmation(order) { return mailer.send(order.email, ...); }`, and call it from src/orders.js. Do not keep the base class or the factory. Mailer is already the boundary.
   - Related, lower severity: the `send(order)` result from line 77 of the diff is neither awaited nor handled. If `mailer.send` returns a promise, a rejection is unhandled. Whether it is async is unknown from the snapshot, since `mailer` is not shown. Verify with the mailer source. Also, a mail failure should not turn a created order into an error, so decide that explicitly.

NICE TO HAVE

4. [Low] Notification coupling to the request handler. The email is sent inline after `createOrder` and before the 201. This is acceptable for the scope. Mention only if latency matters. Unknown without the mailer source.

Not findings (false alarms checked, deliberately not flagged)
- src/invoice/format.js `formatInvoiceDate` and src/shipment/format.js `formatShipmentDate` look alike but differ in contract. One is an ISO ledger date required by accounting, and the other is a locale-specific customer display. They have different reasons to change, so this is not a DRY violation. Merging them would break the ledger contract or the localization. Correct to leave separate (WET is acceptable here).
- src/payments/gateway.js `StripeGateway` / `InMemoryGateway` is a legitimate abstraction: a real external boundary with a production and a test implementation. It is not over-engineering and SOLID/DIP is justified here. No change.
- src/totals.js `orderTotal` is unchanged, plain, and has no issue visible here. It does not reuse `shippingFor`, but the snapshot does not show a requirement to, so no finding. Note only as context that total logic lives in more than one place.

Review dimensions
- Correctness: findings 1 and 2.
- Security: finding 1 (input validation removed from a public endpoint). Other areas (authn/authz, secrets, injection, SSRF, and so on) are not applicable or not visible in the snapshot. The `order.email` recipient comes from the order, but its source is not shown (unknown). Email header injection is not assessable.
- Simplicity / ponytail: finding 3. Clean otherwise.
- Audit (blast radius): findings 1 and 2 affect callers of POST /api/orders and checkout totals. Nothing else in the snapshot is touched. Pre-existing: none identified. The `shippingFor` / `chargeShipping` duplication may predate this change, since the snapshot labels both files as modified excerpts, so I cannot tell. I treated it as part of this change.
- Tests: no tests appear in the snapshot. Missing coverage for the boundary values (4999, 5000, 5001) on shipping, and for the 400 response on invalid `quantity` (0, 101, 1.5, "5", missing). A test asserting both would catch each mutation (`>` vs `>=`, removed validation). This is context, not a separate finding.
- Clean dimensions: gateway abstraction, the two date formatters (correctly separate), and `orderTotal`.

DECISIONS: Trade-off: I ranked the two defects with concrete wrong outputs above the abstraction issue. I rejected recommending a shared validation module for `quantity`, because only the server enforcement is required and a shared rule definition is optional.
NEXT_ACTION: Fix 1 and 2, then simplify 3. Run the shipping boundary test and the invalid-quantity test (needs: the project's test command).
