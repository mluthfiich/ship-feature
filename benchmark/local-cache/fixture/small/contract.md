# Task Contract: Health Endpoint

## 1. Feature summary and goals

Add GET /health uptime monitoring endpoint.

## 2. In-scope / out-of-scope

In scope: GET /health. Out of scope: metrics, database.

## 3. Existing architecture findings and conventions

Express app in src/server.js.

## 4. Assumptions and decisions

No database check needed.

## 5. Edge cases and failure scenarios

Method not allowed returns 405.

## 6. DB schema, constraints, indexes, migration and rollback

None.

## 7. API contract

GET /health -> 200 { "status": "ok" }.

## 8. Backend ownership + allowed paths

Backend engineer owns src/server.js, test/server.test.js.

## 9. Frontend ownership + allowed paths

None.

## 10. UI/UX and SEO requirements

None.

## 11. Shared files + one owner per file

None.

## 12. Atomic tasks, dependencies, completion checks

Task graph:
- T1 | backend-engineer | deps: none | paths: src/server.js,test/server.test.js | ac: AC-1 | check: npm test

## 13. Acceptance criteria

AC-1: GET /health returns 200 ok.

## 14. Test strategy and commands

Run npm test.

## 15. Risks, open questions, and Workflow State

### Workflow State

Phase: PHASE_2
Mode: lean
Contract revision: rev-small-fixture
Approval: approved (rev-small-fixture, turn 1)
Artifacts:
- research-report | COMPLETED | sha256:428e76fcea045a68a70cd4c8379344b0a0395d9abaded9b358614a8eb0a9d8da
- ui-ux-spec | COMPLETED | sha256:17d731f88bd3b328454d4e2d6d3ad26fc35cb2b5e4eb45826b592c56d55a4e40
- seo-spec | COMPLETED | sha256:ff027ddbc3635608f68054b90ddc22466dc92e9672054a2a3fa5934d9ad32a19
Token usage: NOT AVAILABLE FROM RUNTIME
