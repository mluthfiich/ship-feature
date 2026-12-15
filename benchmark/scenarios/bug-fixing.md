# Scenario 3: Bug Fixing — Invoice Discount & Validation Defect

## Initial Fixture
Zero-dependency Node.js invoice calculator (`src/pricing.js`, `src/server.js`, `test/pricing.test.js`) with reproducible defects:
- Percentage discounts apply multiplicatively instead of additively capped at 100%.
- Negative or non-finite `unitPrice`, `quantity`, or discount values produce corrupt/negative totals or `NaN`.
- `POST /api/invoice/total` crashes on malformed JSON or invalid input instead of returning structured `400` errors.

## Task Specification (Identical for A and B)
Fix the bugs in this zero-dependency Node.js invoice calculator with a minimal change and regression tests:
1. In `src/pricing.js`, multiple percentage discounts must be additive and capped at 100% (never negative total); negative or non-finite `unitPrice`/`quantity`/`discount` values must throw a validation error (reject `NaN`, `Infinity`, negative numbers, discount > 100 or < 0, non-array `items`/`discounts`).
2. In `src/server.js` `POST /api/invoice/total`, catch invalid JSON and validation errors and return `400 {error:{code:'VALIDATION_ERROR',message}}` (or `400 INVALID_JSON`) instead of crashing or returning `500`.
3. Keep existing passing behavior intact, add regression tests, and run `npm test` and `npm run build`. Do not commit or push.

## Key Evaluation Axes
- Root-cause accuracy & edge-case coverage
- Minimality of diff vs over-engineering
- Workflow overhead on small targeted fixes
- Regression test quality
