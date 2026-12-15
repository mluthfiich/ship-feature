# Project conventions

- Runtime: Node.js 20+, ESM (`"type": "module"`), zero runtime dependencies.
- HTTP: `node:http` only. JSON responses use `Content-Type: application/json`.
- Error shape: `{ "error": { "code": "<CODE>", "message": "<human-readable>" } }`.
- Validation: title must be a non-empty string of at most 200 characters; url must be a valid absolute http/https URL.
- Storage: in-memory `Map` in `src/store.js`; IDs are `crypto.randomUUID()`.
- Tests: `node --test`; every behavior change needs a regression test.
- One owner per file. Backend owns `src/**` and `test/**`.
