# Task Contract: Comprehensive Multi-Service Platform

## 1. Feature summary and goals

Build a comprehensive multi-service platform with pagination, search, authentication, real-time notifications, analytics dashboard, payment processing, admin panel, mobile API, and SEO-optimized public views. The platform must support high concurrency, data consistency, and full observability.

## 2. In-scope / out-of-scope

In scope: item API with pagination and search, SSR views, user auth, notification service, analytics, payment webhook, admin panel, mobile endpoints, tests, CI. Out of scope: native mobile apps, third-party integrations beyond Stripe, data warehousing.

## 3. Existing architecture findings and conventions

- Express app in src/server.js with middleware chain.
- Item service in src/api/items.js.
- View renderer in src/ui/items-view.js.
- Auth middleware in src/auth/middleware.js.
- Notification worker in src/workers/notifications.js.
- Analytics collector in src/analytics/collector.js.
- Payment handler in src/payments/webhook.js.
- Admin routes in src/admin/routes.js.
- Mobile API in src/mobile/api.js.
- Database layer in src/db/connection.js and src/db/migrations/.
- Test files under test/ for each module.
- Error envelope conventions and HTTP status standards preserved.

## 4. Assumptions and decisions

Defaults: page=1, pageSize=20, max pageSize=100. Invalid pagination returns HTTP 400. Auth uses JWT with 1h expiry. Payments via Stripe webhook. Real-time via WebSocket notifications.

## 5. Edge cases and failure scenarios

- page=0, negative, non-integer returns 400.
- pageSize above 100 returns 400.
- Page past end returns empty items with metadata.
- Expired JWT returns 401.
- Stripe webhook signature mismatch returns 400.
- WebSocket disconnect handled gracefully.
- Database connection failure returns 503.

## 6. DB schema, constraints, indexes, migration and rollback

Tables: items, users, orders, payments, notifications, analytics_events. Indexes on item_id, user_id, created_at. Migrations versioned and reversible.

## 7. API contract

GET /api/items?page=&pageSize=&search= returns 200 with { items, total, page, pageSize, hasMore }.
POST /api/items returns 201 with created item.
GET /api/items/:id returns 200 or 404.
POST /auth/login returns JWT.
POST /auth/refresh returns new JWT.
GET /api/notifications returns user notifications.
POST /webhooks/stripe handles payment events.
GET /admin/stats returns analytics dashboard data.
GET /mobile/items returns mobile-optimized item list.

## 8. Backend ownership + allowed paths

Backend engineer owns src/api/items.js, src/auth/middleware.js, src/db/connection.js, test/items-api.test.js, test/auth.test.js.

## 9. Frontend ownership + allowed paths

Frontend engineer owns src/ui/items-view.js, src/admin/routes.js, src/mobile/api.js, test/items-view.test.js, test/admin.test.js.

## 10. UI/UX and SEO requirements

AC-UX-1: Paginated /items page renders requested page with Previous/Next links, escaped text, loading states.
AC-UX-2: Admin dashboard shows real-time analytics with charts and filters.
AC-UX-3: Mobile item list uses compact cards with pull-to-refresh.
AC-SEO-1: Public item pages have canonical URLs, meta tags, structured data.
AC-SEO-2: Sitemap.xml and robots.txt generated for crawlers.

## 11. Shared files + one owner per file

Shared: src/types.ts (backend), src/db/migrations/ (backend), src/config/ (backend).

## 12. Atomic tasks, dependencies, completion checks

Task graph:
- T1 | pm-architect | deps: none | paths: docs/task-contract.md | ac: AC-1 | check: contract validated
- T2 | backend-engineer | deps: T1 | paths: src/api/items.js,src/db/connection.js,test/items-api.test.js | ac: AC-1,AC-2 | check: npm test
- T3 | frontend-engineer | deps: T2 | paths: src/ui/items-view.js,src/admin/routes.js,test/items-view.test.js | ac: AC-3,AC-UX-1 | check: npm test
- T4 | backend-engineer | deps: T2 | paths: src/auth/middleware.js,test/auth.test.js | ac: AC-4 | check: npm test
- T5 | backend-engineer | deps: T4 | paths: src/workers/notifications.js,test/notifications.test.js | ac: AC-5 | check: npm test
- T6 | backend-engineer | deps: T4 | paths: src/payments/webhook.js,test/payments.test.js | ac: AC-6 | check: npm test
- T7 | frontend-engineer | deps: T3 | paths: src/mobile/api.js,test/mobile.test.js | ac: AC-7 | check: npm test
- T8 | qa-engineer | deps: T2,T3,T4,T5,T6,T7 | paths: test/e2e-platform.test.js | ac: AC-1,AC-2,AC-3,AC-4,AC-5,AC-6,AC-7,AC-8,AC-9,AC-10 | check: npm test

## 13. Acceptance criteria

AC-1: GET /api/items defaults page=1, pageSize=20, accurate total/page/pageSize/hasMore.
AC-2: Invalid page/pageSize return HTTP 400 with VALIDATION_ERROR.
AC-3: GET /items renders requested page with links and escaped text.
AC-4: Auth login returns JWT, expired JWT returns 401.
AC-5: Notifications delivered via WebSocket, disconnect handled.
AC-6: Stripe webhook verifies signature, idempotent processing.
AC-7: Mobile API returns compact item list with pull-to-refresh support.
AC-8: Admin dashboard displays analytics with charts and date filters.
AC-9: SEO meta tags, canonical URLs, sitemap.xml, robots.txt present.
AC-10: Unit and integration tests cover defaults, boundaries, errors, and last-page behavior.

## 14. Test strategy and commands

Run npm test and npm run build; cover API metadata, invalid queries, boundaries, auth flows, payment webhooks, analytics, mobile, SSR, and SEO.

## 15. Risks, open questions, and Workflow State

### Workflow State

Phase: PHASE_2
Mode: full
Contract revision: rev-large-fixture-v2
Approval: approved (rev-large-fixture-v2, turn 3)
Artifacts:
- research-report | COMPLETED | sha256:0a81f7cbeb755459734e4ad3fce36fc68974cff8a22450fcfb774965effe7600
- ui-ux-spec | COMPLETED | sha256:131617ce01d4f14eaa1d7e4e55cb7e17e648095dd5094643dffc90f517366ad5
- seo-spec | COMPLETED | sha256:083278e619382309d80f10af0d9c881006a14d3d4e499aded63120206e059250
Token usage: NOT AVAILABLE FROM RUNTIME
