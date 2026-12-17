# Superseded runs: installed scripts crashed in an ES-module project

Five Claude Code QUICK runs (`claude-sonnet-5-5`, repo `ae80317`, clean tree) made after `SKILL.md` was fixed to name the script location.

The orchestrator now found the router, but `node .claude/skills/ship-feature/scripts/workflow-check.js route …` failed with `ReferenceError: require is not defined in ES module scope`: the scripts are CommonJS, and Node resolves the module type from the nearest `package.json`, which in the benchmark fixture (and in any project with `"type": "module"`) is the project's own. Installed skills therefore could not run their helper scripts in ES-module projects.

| Runs | Recorded status | What happened |
|---|---|---|
| Q-1, Q-3, Q-5 | FAIL | stopped after about 10 s, no edit: followed the new rule to stop and report when `route` cannot run (correct, fail-closed) |
| Q-2, Q-4 | PASS | copied the skill to a scratch directory with its own `{"type":"commonjs"}` and ran the router there |

Fix: `skills/ship-feature/scripts/package.json` (`{ "type": "commonjs" }`), with a regression test that installs into an ES-module project and runs the installed router. Records are kept unedited and are not part of any summary.
