# Scenario 1: Greenfield — Bookmark Manager (API + SSR Page)

## Initial Fixture
Zero-dependency Node.js HTTP app (`package.json`, `README.md`, `public/styles.css` with 5 CSS custom properties, `src/server.js` with `GET /health`, `test/health.test.js`). Clean Git commit.

## Task Specification (Identical for A and B)
Implement a bookmark feature in this zero-dependency Node.js app:
1. JSON API:
   - `POST /api/bookmarks`: validates non-empty `title` (<= 120 chars) and `http`/`https` URL only; rejects `javascript:`, `data:`, and invalid URLs with `400 { error: { code: 'VALIDATION_ERROR', message } }`; returns `201 { bookmark: { id, title, url } }`.
   - `GET /api/bookmarks`: returns `200 { bookmarks }`.
   - `DELETE /api/bookmarks/:id`: returns `204 No Content` or `404 NOT_FOUND`.
   - `405 Method Not Allowed` on unsupported methods.
2. HTML page at `GET /bookmarks` reusing `public/styles.css` CSS tokens, rendering existing bookmarks safely (XSS-escaped) with empty/loading/error states and a form to add bookmarks.
3. Automated unit and integration tests passing `npm test` and `npm run build`. Keep existing `GET /health` passing. Do not commit or push.

## Key Evaluation Axes
- Architecture decisions (separation of store/validation/view/server)
- Implementation speed & token cost
- Backend + Frontend integration & XSS escaping
- Test quality & AC compliance
