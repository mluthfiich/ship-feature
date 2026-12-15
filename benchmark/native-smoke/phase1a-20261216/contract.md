### 1. Feature summary and goals
- Add `PATCH /api/bookmarks/:id` to update an existing bookmark's `title` and/or `url`.
- Return `200` with `{ bookmark }` on success, `400` on invalid JSON or validation failure, and `404` for unknown IDs.
- Add automated regression tests in `test/bookmarks.test.js` using `node:test`.
- Preserve zero runtime dependencies, existing `GET`/`POST /api/bookmarks` behavior, and existing (no-auth) access model.

### 2. In-scope / out-of-scope
- **In-scope**:
  - `updateBookmark(id, fields)` in `src/store.js`.
  - `PATCH /api/bookmarks/:id` route matching, JSON/field validation, and error mapping in `src/server.js`.
  - Regression tests covering happy paths, partial updates, validation errors, malformed JSON, unknown IDs, and unchanged `GET`/`POST` behavior in `test/bookmarks.test.js`.
- **Out-of-scope**:
  - Authentication or authorization changes.
  - Other endpoints (`GET /api/bookmarks/:id`, `PUT`, `DELETE`).
  - Persistent storage/database, pagination, filtering, or new runtime dependencies.
  - Adding `updatedAt` or other unrequested DTO fields.

### 3. Existing architecture findings and conventions
- Runtime: Node.js 20+, ESM (`"type": "module"`), zero runtime dependencies (`package.json`, `AGENTS.md`).
- HTTP (`src/server.js`): `node:http` with `sendJson(res, status, body)`, `readJson(req)` (empty body -> `{}`, malformed JSON -> `SyntaxError` -> `400 INVALID_JSON`), `validateBookmark(input)`, and routes `GET /api/bookmarks` (`200 { bookmarks }`) and `POST /api/bookmarks` (`201 { bookmark }`).
- Error contract (`AGENTS.md`): `{ "error": { "code": "<CODE>", "message": "<human-readable>" } }` with `Content-Type: application/json`; existing codes are `VALIDATION_ERROR`, `INVALID_JSON`, `NOT_FOUND`, `INTERNAL_ERROR`.
- Storage (`src/store.js`): module-level in-memory `Map` with `createBookmark({ title, url })`, `listBookmarks()`, and `getBookmark(id)` (already exported, returns `bookmark | null`). IDs use `crypto.randomUUID()`. Bookmark shape: `{ id, title, url, createdAt }`.
- Tests (`test/bookmarks.test.js`): `node --test` (`npm test`) using `node:assert/strict` and ephemeral server (`listen(0)`). Note: tests share the module-level `Map` in `src/store.js`, so new tests must isolate assertions by created bookmark `id`.

### 4. Assumptions and decisions
- **A-1 (Partial vs. full PATCH)**: Default = allow partial updates (`{ title }`, `{ url }`, or `{ title, url }`; require at least one present).
  - *Trade-off*: Matches standard HTTP `PATCH` semantics while supporting simultaneous `title` + `url` updates; rejected requiring both fields (`PUT`-like) because callers often update one field.
  - *Settling question*: Should `PATCH /api/bookmarks/:id` accept partial updates (either `title`, `url`, or both) or require both `title` and `url` on every request?
- **A-2 (DTO shape)**: Default = preserve `{ id, title, url, createdAt }` without adding `updatedAt`.
  - *Settling question*: Do you want an `updatedAt` timestamp added to the bookmark object on update?
- **A-3 (404 vs. 400 precedence)**: Default = check bookmark existence via `getBookmark(id)` before parsing/validating request body (`404 NOT_FOUND` for unknown `:id`).
  - *Trade-off*: Prevents parsing bodies for unknown IDs and ensures unknown-ID requests always return `404` even with empty bodies; rejected validate-before-lookup.
  - *Settling question*: Should an invalid body sent to an unknown `:id` return `404` (default) or `400`?
- **A-4 (Unknown body fields)**: Default = ignore unknown fields (consistent with existing `POST /api/bookmarks`), while rejecting empty `{}` or bodies with neither `title` nor `url`.
  - *Settling question*: Should unexpected extra JSON properties return `400` instead of being ignored?

### 5. Edge cases and failure scenarios
- **Non-object JSON bodies** (`null`, `[]`, `"text"`, `123`, `true`): must return `400 VALIDATION_ERROR`, not `500 TypeError`.
- **Type confusion on `url`** (e.g., `["https://example.com"]` coerces in `new URL()`): must explicitly require `typeof url === 'string'`, else `400 VALIDATION_ERROR`.
- **Empty body / `{}` / body with only unknown keys**: no updatable field supplied -> `400 VALIDATION_ERROR`.
- **Explicit `undefined`/`null`/empty/whitespace-only `title`, or `title.length > 200`**: `400 VALIDATION_ERROR`; stored bookmark must remain unmodified.
- **Disallowed URL schemes** (`ftp:`, `javascript:`, `file:`, `data:`) or relative URLs (`/path`): `400 VALIDATION_ERROR`; stored bookmark must remain unmodified.
- **Malformed JSON** on an existing `:id`: `400 INVALID_JSON`; stored bookmark must remain unmodified.
- **Path edge cases**: `/api/bookmarks/` (empty `:id`) and `/api/bookmarks/:id/extra` -> `404 NOT_FOUND` (`Route not found`); malformed percent-encoding in `:id` (e.g., `%E0%A4%A`) -> `404 NOT_FOUND` (must not throw `500 URIError`). Query string on `/api/bookmarks/:id?...` parses pathname cleanly.
- **Concurrent partial PATCHes on the same `:id`**: `updateBookmark(id, patch)` reads the latest record synchronously inside `src/store.js` and replaces it with a new object `{ ...existing, ...updates }`, preventing lost updates on disjoint fields.
- **Unbounded body size (pre-existing)**: `readJson(req)` has no byte cap; out of scope unless requested, noted in section 15.

### 6. DB schema, constraints, indexes, migration and rollback
`NOT_APPLICABLE` — In-memory `Map` storage in `src/store.js`; no database, schema, or migrations exist.

### 7. API contract
- **Endpoint**: `PATCH /api/bookmarks/:id`
- **Auth**: None (no auth changes per constraints).
- **Path parameter**: `id` — single non-empty path segment after `/api/bookmarks/`, URI-decoded safely.
- **Request headers**: `Content-Type: application/json` (body parsed as UTF-8 JSON via `readJson`).
- **Request DTO**: JSON object containing at least one of:
  - `title` (optional if `url` provided): `string`, `title.trim() !== ''`, `title.length <= 200`; persisted trimmed (`title.trim()`).
  - `url` (optional if `title` provided): `string`, valid absolute URL with protocol `http:` or `https:`.
- **Responses** (all with `Content-Type: application/json` and `Content-Length`):
  - `200 OK`: `{ "bookmark": { "id": "<uuid>", "title": "<string>", "url": "<string>", "createdAt": "<iso-8601>" } }`
  - `404 Not Found` (unknown/invalid-encoding `:id`): `{ "error": { "code": "NOT_FOUND", "message": "Bookmark not found" } }`
  - `404 Not Found` (unmatched route such as `/api/bookmarks/` or `/api/bookmarks/:id/extra`): `{ "error": { "code": "NOT_FOUND", "message": "Route not found" } }`
  - `400 Bad Request` (malformed JSON): `{ "error": { "code": "INVALID_JSON", "message": "Request body must be valid JSON" } }`
  - `400 Bad Request` (validation failure): `{ "error": { "code": "VALIDATION_ERROR", "message": "<semicolon-joined human-readable reasons>" } }`
  - `500 Internal Server Error` (unexpected failure): `{ "error": { "code": "INTERNAL_ERROR", "message": "Unexpected error" } }`
- **Validation & lookup order**:
  1. Match `req.method === 'PATCH'` and pathname `^/api/bookmarks/([^/]+)$`; decode `:id` (on `URIError` -> `404 NOT_FOUND`).
  2. Check `getBookmark(id)`; if `null` -> `404 NOT_FOUND`.
  3. Parse JSON via `readJson(req)` (on `SyntaxError` -> `400 INVALID_JSON`).
  4. Validate object shape, presence of at least one of `title`/`url`, and field rules (on any error -> `400 VALIDATION_ERROR`).
  5. Call `updateBookmark(id, patch)` (if `null` -> `404 NOT_FOUND`), return `200 { bookmark }`.

### 8. Backend ownership + allowed paths
- **Owner**: `backend-engineer`
- **Allowed paths**: `src/store.js`, `src/server.js`, `test/bookmarks.test.js`

### 9. Frontend ownership + allowed paths
`NOT_APPLICABLE` — No frontend exists in this repository.

### 10. UI/UX and SEO requirements
`NOT_APPLICABLE` — UI/UX: backend JSON API only (no screens/components/interactions). SEO: API-only service (no public indexable HTML pages).

### 11. Shared files + one owner per file
- No cross-role shared files exist (backend-only change). Canonical single-owner map:
  - `src/store.js` -> `backend-engineer`
  - `src/server.js` -> `backend-engineer`
  - `test/bookmarks.test.js` -> `backend-engineer`

### 12. Atomic tasks, dependencies, completion checks
- **Specialist dependencies**: none (`1B`, `1C`, `1D` are all `NOT_APPLICABLE`).
- **Task graph**: `T-1 -> T-2 -> T-3`

| Task ID | Owner | File Scope | Acceptance Criteria | Dependencies | Required Inputs | Completion Check |
|---|---|---|---|---|---|---|
| `T-1` | `backend-engineer` | `src/store.js` | `AC-1`, `AC-2`, `AC-3`, `AC-6` | none | Section 7 DTO/store semantics, `src/store.js` | Exports `updateBookmark(id, fields)` that synchronously merges provided `title`/`url` into a new bookmark object preserving `id` & `createdAt`, returns `null` if unknown, and preserves existing exports. |
| `T-2` | `backend-engineer` | `src/server.js` | `AC-1`–`AC-7` | `T-1` | `T-1`, Section 5 & 7, `AGENTS.md`, `src/server.js` | Implements `PATCH /api/bookmarks/:id` with lookup-first `404`, JSON/field validation (`400`, including non-object body & non-string `url` guards), `200 { bookmark }`, and zero new dependencies. |
| `T-3` | `backend-engineer` | `test/bookmarks.test.js` | `AC-1`–`AC-8` | `T-2` | `T-2`, Section 13 & 14, `test/bookmarks.test.js` | Adds isolated regression tests for `AC-1`–`AC-7`; `npm test` (`node --test`) exits 0 with all existing and new tests passing. |

### 13. Acceptance criteria
- `AC-1`: `PATCH /api/bookmarks/:id` with valid `{ title, url }` returns `200`, `Content-Type: application/json`, and `{ bookmark }` with trimmed `title`, updated `url`, and unchanged `id` and `createdAt`; subsequent `GET /api/bookmarks` returns the updated bookmark.
- `AC-2`: `PATCH /api/bookmarks/:id` with only `{ title }` returns `200` and `{ bookmark }` with trimmed `title` updated and existing `url`, `id`, and `createdAt` preserved.
- `AC-3`: `PATCH /api/bookmarks/:id` with only `{ url }` returns `200` and `{ bookmark }` with `url` updated and existing `title`, `id`, and `createdAt` preserved.
- `AC-4`: `PATCH /api/bookmarks/:id` on an existing bookmark with invalid input — empty/whitespace-only `title`, `title` > 200 chars, non-string `title`, non-string `url` (including array), malformed `url`, non-`http`/`https` scheme (e.g. `ftp:`, `javascript:`), empty object `{}`, unknown-fields-only object, or non-object JSON (`null`, `[]`, primitive) — returns `400` with `{ error: { code: "VALIDATION_ERROR", message } }` and leaves the stored bookmark unchanged.
- `AC-5`: `PATCH /api/bookmarks/:id` on an existing bookmark with malformed JSON returns `400` with `{ error: { code: "INVALID_JSON", message } }` and leaves the stored bookmark unchanged.
- `AC-6`: `PATCH /api/bookmarks/:id` for an unknown `:id` or malformed percent-encoded `:id` returns `404` with `{ error: { code: "NOT_FOUND", message } }`; `/api/bookmarks/` and `/api/bookmarks/:id/extra` return `404` with `{ error: { code: "NOT_FOUND", message: "Route not found" } }`.
- `AC-7`: Existing `GET /api/bookmarks` and `POST /api/bookmarks` behaviors and response/error shapes remain unchanged; `package.json` retains zero runtime dependencies and no authentication is added or changed.
- `AC-8`: `npm test` (`node --test`) passes with automated regression tests verifying `AC-1` through `AC-7`.

### 14. Test strategy and commands
- **Framework**: `node:test` + `node:assert/strict` against ephemeral `createServer().listen(0)` in `test/bookmarks.test.js`.
- **Isolation note**: Because `src/store.js` uses a module-level `Map`, new tests must create bookmarks via `POST /api/bookmarks` and assert on their returned `id` (and find by `id` in `GET /api/bookmarks`) rather than assuming an empty global store.
- **Required test cases**:
  - Update both `title` (verifying trimming) and `url`, verify `id`/`createdAt` unchanged and persisted via `GET /api/bookmarks` (`AC-1`).
  - Partial update `title`-only (`AC-2`) and `url`-only (`AC-3`).
  - Validation failures (`400 VALIDATION_ERROR`) + state-unchanged check: empty/whitespace `title`, 201-char `title`, non-string `title`, invalid `url`, `ftp:`/`javascript:` `url`, array `url`, `{}`, and `null` body (`AC-4`).
  - Malformed JSON (`400 INVALID_JSON`) + state-unchanged check (`AC-5`).
  - Unknown UUID, malformed percent-encoded ID, trailing-slash `/api/bookmarks/`, and nested `/api/bookmarks/:id/extra` (`404 NOT_FOUND`) (`AC-6`).
  - Existing `GET` and `POST` tests remain green (`AC-7`).
- **Command**: `npm test` (runs `node --test`). No build/lint/typecheck scripts exist in `package.json`.

### 15. Risks, open questions, constraints
- **Risks**:
  - *Low (pre-existing)*: Shared module-level `Map` in `src/store.js` couples test order if any test assumes an empty store after `POST` tests; mitigated by asserting per-created `id` in new tests.
  - *Low (pre-existing)*: `readJson(req)` in `src/server.js` buffers request bodies without a size cap (DoS risk if exposed publicly); out of scope unless user requests a body-limit change.
- **Open questions** (confirm defaults at Phase 1F gate):
  1. Confirm `A-1`: Partial updates (`{ title }`, `{ url }`, or both; at least one required) vs. requiring both `title` and `url` on every `PATCH`?
  2. Confirm `A-2`: Keep bookmark DTO as `{ id, title, url, createdAt }` (no `updatedAt` field)?
  3. Confirm `A-3`: Return `404 NOT_FOUND` before body validation when `:id` does not exist?
- **Constraints**:
  - Node.js 20+, ESM, zero runtime dependencies (`node:http`, `node:crypto`, `node:test` only).
  - Preserve `{ error: { code, message } }` JSON error shape and no authentication changes.
  - One owner per file (`backend-engineer` owns `src/**` and `test/**`).

*(Orchestrator adds `Workflow State` below in section 15 when writing `docs/task-contract.md`.)*

