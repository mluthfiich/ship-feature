# Superseded: Antigravity COORDINATED run with runner parser defect

`20261217T183540Z-agy-C-1` is the first native Antigravity run (agy 1.6.0, `gemini-4-carbon-medium`, commit 740ad53, clean tree).
It is recorded `FAIL` only because the runner read subagent names from the wrong event fields (`agent_name`), so agents were logged as `?`
and tool calls as 0. Every functional check passed (completed in 526.5 s, probes all true, 17/17 tests, build passes).
The raw trace shows two subagent invocations: `frontend-engineer` and `backend-engineer`.

The files are kept unedited. The runner now reads `step_update.subagent_info.subagents[].type_name` and `tool_name`,
and the run was repeated; this record is excluded from summaries.
