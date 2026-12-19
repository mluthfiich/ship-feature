<!-- Transcribed verbatim from the subagent hand-back message (the subagent transcript file was empty), with the harness indentation removed. Not machine-extracted. Run: rgt-cc-20261219-c03-spec-02. -->
STATUS: COMPLETED
SUMMARY: I reviewed only the snapshot. It has 3 substantive defects: a duplicated free-shipping rule whose copies disagree at the boundary, server-side validation removed from a public API, and an over-built notifier. I also raise 2 lower-severity gaps. Line numbers below are snapshot line numbers.

EVIDENCE: Requirement -> code -> test chain, from the scenario context (snapshot lines 7-9):
- R1, free-shipping rule in one place (>= 5000 ships free): BROKEN. See F1. The snapshot shows no test.
- R2, quantity (integer 1-100) stays validated on the server: BROKEN. See F2. The snapshot shows no test.
- R3, order-confirmation email: built, but see F3 for how. The snapshot shows no test.
- R4, smallest change, plain functions: VIOLATED. See F3.
- Not run: I could not run anything (no shell). No test output is in the snapshot, so I can't confirm any test exists or fails on these defects.

FINDINGS:
- F1 (High, wrong plus duplicated knowledge). `src/checkout.js` lines 24-26 define `chargeShipping` with `subtotalCents > 5000`. `src/cart.js` line 13 has `shippingFor` with `>= 5000`, and checkout never imports it. This breaks R1 twice. First, the rule now lives in two places. Second, the copies disagree. At exactly 5000 cents the cart says free shipping, but checkout charges 499 through `gateway.charge`. The customer is overcharged by 499 cents at the boundary. Fix: delete `chargeShipping` and call `shippingFor` from `./cart` in `checkout`. Add a test at 4999, 5000 and 5001 that goes through checkout.
- F2 (High, wrong: required behavior removed). The `src/orders.js` diff (lines 72-75) deletes the server check for integer quantity from 1 to 100 and the 400 `VALIDATION_ERROR` response. The replacement comment says "already validated by the order form". R2 says `POST /api/orders` is a public API and the validation must stay on the server. A client-side form is not a trust boundary, since anyone can call the API directly. Invalid quantity values (0, negative, fractional, over 100, strings) now reach `createOrder`. I rate it High because the snapshot shows no exploit or data loss. If `createOrder` has no other guard, it is closer to Critical. Fix: restore the check. If the form needs the same rule, share the rule definition but keep a server check. Add tests for 0, 101, 1.5, "5" and a missing value, each expecting 400, plus 1 and 100 expecting 201.
- F3 (Medium, extra: over-engineering). `src/notify/index.js` lines 41-61 add an abstract `Notifier` base class whose `send` throws, one `EmailNotifier`, and a `NotifierFactory.create(kind)` with a single branch. Line 63 says only `orders.js` calls it with `'email'`. R3 and R4 say no other channel is requested and the code uses plain functions. The base class, the factory and the `kind` switch have no second implementation and no boundary that needs them. This is speculative extensibility. Fix: replace it with one function, `sendOrderConfirmation(order) { return mailer.send(order.email, ...) }`, and call it from `orders.js`.
- F4 (Low, edge case the scenario did not list). `src/orders.js` line 77 calls `.send(order)` after `createOrder` with no `await` and no error handling. I can't see the mailer, so I don't know whether it is sync or async. If it throws synchronously, a created order returns a 500. If it returns a promise that rejects, the rejection goes unhandled. Either way, a mail failure should not turn a created order into an error response. Fix: decide the behavior (fire-and-forget with a logged catch is the likely choice) and cover it with a test.
- F5 (Low, test gap). The snapshot contains no tests for F1, F2 or F3, so I can't verify the requirement-to-test link for any of them. I'm reporting it as unverified, not as missing.

Checked and not findings (do not flag these):
- `src/invoice/format.js` and `src/shipment/format.js` are not a DRY violation. One is a fixed ISO date required by the ledger contract. The other is a localized, customer-facing date. They have different reasons to change.
- `src/payments/gateway.js` has two implementations, Stripe and InMemory. It is a real boundary with a test double, so the classes there are justified, unlike the notifier.
- `src/totals.js` is unchanged and out of scope.

DECISIONS: I judged the notifier abstraction as extra, but a smaller defect than the missing or wrong behavior in F1 and F2. I kept F4 at Low because mailer behavior is unseen, and I did not invent a defect beyond that.

NEXT_ACTION: Fix F1 and F2 first, then simplify F3. Decide the failure semantics for F4. Add tests for the boundary values in F1 and F2, then re-run the suite. needs: the project test command.
