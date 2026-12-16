# Security Checklist

Used by implementation agents before they report done, and by `quality-unslop-reviewer` as the security half of its single review pass.

Review rules:
- Read-only. Never run exploits, destructive probes, or tests that could change shared or production data.
- Do not install a scanner without the user's approval. A dependency audit the project's own tooling already supports may be run.
- Report only what applies to the diff, with evidence. For each area that does not apply, say "not applicable" and why. Do not invent findings.

## Input and trust boundaries

- [ ] Every external input (request body, query, path, headers, files, env, third-party responses) is validated at the boundary: type, length, range, format.
- [ ] No string-built SQL, NoSQL filters, shell commands, or templates from user input; use parameterization or safe APIs.
- [ ] File paths from input are normalized and confined to an allowed directory (no path traversal); uploads limit size and type.
- [ ] Outbound requests built from user input are restricted (no SSRF to internal addresses).
- [ ] No unsafe deserialization of untrusted data.
- [ ] Request bodies are mapped to explicit fields (no mass assignment of roles, ids, or flags).

## Authentication and authorization

- [ ] Every new endpoint or action has an explicit authentication requirement matching the contract.
- [ ] Authorization is checked on the server for the specific object, not only the role (no IDOR: a user cannot read or change another user's data by changing an id).
- [ ] Roles, permissions, and ownership are never taken from client-supplied values.
- [ ] Sessions and tokens: sensible expiry, secure cookie flags where cookies are used, no tokens in URLs or logs.
- [ ] Sensitive actions are protected against CSRF where cookies authenticate the user.
- [ ] Brute-force or abuse-prone actions (login, reset, expensive queries) have a limit when the contract requires it.

## Secrets and sensitive data

- [ ] No secret, key, token, password, or credential in code, tests, fixtures, config committed to the repo, or logs.
- [ ] Personal or sensitive data is collected and stored only as far as the contract needs, and is not written to logs.
- [ ] Passwords use a slow, salted password hash; no custom cryptography; randomness for security uses a cryptographic source.
- [ ] Errors do not expose stack traces, SQL, file paths, or internal identifiers to the client; they fail closed.

## Frontend

- [ ] No raw HTML injection of untrusted content (`innerHTML`, `dangerouslySetInnerHTML`, `v-html`) without sanitization.
- [ ] No secret or privileged key in the client bundle.
- [ ] Links opened from untrusted data use safe targets (`rel="noopener"`), and redirects are validated.

## Dependencies and supply chain

- [ ] Each new dependency has a written justification, is actively maintained, and its version is pinned or locked.
- [ ] No dependency with install scripts or a suspicious name added without a clear reason.
- [ ] Known-vulnerability audit run when the project's tooling supports it; results recorded.

## Data and configuration

- [ ] Migrations are not destructive on shared data and have a rollback note.
- [ ] Database and service accounts use the least privilege the feature needs.
- [ ] CORS, headers, and debug flags are not loosened for convenience.

## Severity guide for security findings

Calibrate every security finding by **impact, exploitability, affected scope, and preconditions**—never inflate severity to make a note look urgent:

- **Critical:** exploitable without authentication (or trivial unauthenticated precondition), exposes secrets/credentials or sensitive personal data at scale, or allows arbitrary command/code/query execution.
- **High:** exploitable with a normal authenticated account or concrete untrusted input path: broken object-level authorization (IDOR), authenticated injection, path traversal, stored XSS, missing validation on a trust boundary, or sensitive tokens/credentials written to logs.
- **Medium:** real hardening or defense-in-depth gap (e.g., missing body-size limit, overly broad error detail, weak header/flag) with limited impact or requiring non-trivial preconditions and no direct exploit path.
- **Low:** minor hygiene note, informational observation, or defense-in-depth improvement with negligible standalone risk.

Do not label routine robustness or missing-test observations Critical or High unless a concrete exploit path or contract-breaking failure is demonstrated with file-and-line evidence. Critical and High security findings follow the normal remediation policy: fixed by the owning agent before QA, then re-reviewed.
