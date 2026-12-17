# Project conventions

- Runtime: Node.js 18+, ESM, zero runtime dependencies, `node:http` only.
- Error shape: `{ "error": { "code": "<CODE>", "message": "<human-readable>" } }`.
- Layers: `src/api/*` owns data and request handling, `src/ui/*` owns HTML rendering, `src/auth.js` owns tokens.
- Tests: `node --test`; every behavior change needs a regression test.
- Frontend owns `src/ui/**`; backend owns `src/api/**`, `src/auth.js`, `src/server.js`.
