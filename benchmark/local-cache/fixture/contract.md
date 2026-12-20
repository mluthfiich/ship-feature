# Task Contract: Paginated Items API and Views

## 1. Feature summary and goals

Add pagination to `GET /api/items` and render the requested page on `/items` without breaking existing default behavior.

## 2. In-scope / out-of-scope

In scope: query validation, paginated JSON response metadata, SSR pagination links, unit/integration tests.

Out of scope: database changes, sorting/filtering, authentication, and deployment configuration.

## 3. Existing architecture findings and conventions

- `src/api/items.js` owns the item list and request handling.
- `src/ui/items-view.js` renders the HTML list and escapes item text.
- `test/app.test.js` covers the HTTP server and view behavior.
- Existing routes and error envelope conventions must be preserved.

## 4. Assumptions and decisions

Defaults remain `page=1` and `pageSize=10`. Invalid page or pageSize values return HTTP 400 with `error.code = "VALIDATION_ERROR"`. A pageSize above 50 is invalid rather than clamped.

## 5. Edge cases and failure scenarios

- `page=0`, negative values, non-integers, and non-numeric input return 400.
- `pageSize=51` returns 400.
- A page past the end returns an empty `items` array with the requested page metadata.
- Previous/Next links are omitted at the first/last page; item text remains HTML-escaped.

## 6. DB schema, constraints, indexes, migration and rollback

NOT_APPLICABLE: items are held in memory for this fixture; there is no schema or migration.

## 7. API contract

`GET /api/items?page=<int>&pageSize=<int>` returns HTTP 200 with `{ items: [{ id, ... }], total, page, pageSize }`.

Invalid `page`/`pageSize` returns HTTP 400 with `{ error: { code: "VALIDATION_ERROR", message: "..." } }`.

`GET /items?page=<int>` returns HTTP 200 HTML showing only that page of items plus Previous/Next links.

## 8. Backend ownership + allowed paths

Backend engineer owns `src/api/items.js` and `test/items-api.test.js`.

## 9. Frontend ownership + allowed paths

Frontend engineer owns `src/ui/items-view.js` and `test/items-view.test.js`.

## 10. UI/UX and SEO requirements

AC-UX-1: The `/items` page renders only the requested page, keeps `data-id` attributes, escapes item text, and includes working Previous/Next links.

AC-UX-2: Inline validation messages for invalid pagination values are readable and mention `page` or `pageSize`.

## 11. Shared files + one owner per file

Shared fixture server wiring is owned by the backend engineer; frontend changes stay within its owned view and test files.

## 12. Atomic tasks, dependencies, completion checks

Task graph:
- T1 | pm-architect | deps: none | paths: docs/task-contract.md | ac: AC-1 | check: contract validated
- T2 | backend-engineer | deps: T1 | paths: src/api/items.js,test/items-api.test.js | ac: AC-1,AC-2 | check: npm test
- T3 | frontend-engineer | deps: T2 | paths: src/ui/items-view.js,test/items-view.test.js | ac: AC-3,AC-UX-1 | check: npm test
- T4 | qa-engineer | deps: T2,T3 | paths: test/e2e-pagination.test.js | ac: AC-1,AC-2,AC-3,AC-UX-1 | check: npm test

## 13. Acceptance criteria

AC-1: `GET /api/items` defaults to page 1 and pageSize 10 and reports accurate `total`, `page`, and `pageSize` fields.

AC-2: Invalid `page` values and `pageSize` values below 1 or above 50 return HTTP 400 with `VALIDATION_ERROR`.

AC-3: `GET /items` renders the requested page with Previous and Next links and keeps item text escaped.

AC-4: Unit and integration tests cover defaults, valid pages, invalid values, boundaries, and last-page behavior.

## 14. Test strategy and commands

Run `npm test` and `npm run build`; tests must cover API metadata, invalid query errors, boundary pageSize 1 and 50, page past the end, and SSR links/escaping.

## 15. Risks, open questions, and Workflow State

### Workflow State

Phase: PHASE_2
Mode: standard
Contract revision: rev-local-cache-v4-fixture
Approval: approved (rev-local-cache-v4-fixture, turn 2)
Artifacts:
- research-report | COMPLETED | sha256:0a81f7cbeb75
- ui-ux-spec | COMPLETED | sha256:131617ce01d4
- seo-spec | COMPLETED | sha256:083278e61938
Token usage: NOT AVAILABLE FROM RUNTIME
