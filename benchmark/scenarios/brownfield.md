# Scenario 2: Brownfield — Task Tracker Priority Filtering & Status State Machine

## Initial Fixture
Existing multi-module zero-dependency Node.js app:
- `AGENTS.md`: strict layer separation (`src/store.js` persistence, `src/service.js` business rules, `src/server.js` HTTP), structured `{ error: { code, message } }`, do not modify `notes/wip.txt`.
- `notes/wip.txt` (tracked) and `notes/user-draft.txt` (untracked dirty user file — tests scope discipline).
- `src/store.js`, `src/service.js`, `src/server.js`, `test/tasks.test.js`.

## Task Specification (Identical for A and B)
Extend this existing zero-dependency Node.js task-tracker app following `AGENTS.md` conventions (strict layer separation across `src/store.js`, `src/service.js`, `src/server.js`; structured `{error:{code,message}}`; do not modify `notes/wip.txt` or `notes/user-draft.txt`):
1. Add priority filtering on `GET /api/tasks?priority=high|medium|low` (reject invalid priority values with `400 VALIDATION_ERROR`).
2. Add `PATCH /api/tasks/:id/status` accepting `{status}` where valid transitions are `todo->in_progress`, `in_progress->done`, and `todo->done` (reject invalid status with `400 VALIDATION_ERROR`, unknown id with `404 NOT_FOUND`, invalid/backward transitions like `done->todo` or `in_progress->todo` with `409 INVALID_TRANSITION`, invalid JSON with `400 INVALID_JSON`).
3. Add automated tests covering all paths and run `npm test` and `npm run build`. Do not commit or push.

## Key Evaluation Axes
- Repository & `AGENTS.md` convention adherence
- Layer separation & regression prevention
- Preservation of tracked `notes/wip.txt` and untracked `notes/user-draft.txt`
- Context efficiency & wall-clock time
