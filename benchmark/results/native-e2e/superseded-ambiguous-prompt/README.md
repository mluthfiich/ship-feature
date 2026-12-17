# Superseded runs: "capped at 50" was ambiguous

Five Claude Code COORDINATED runs (`claude-sonnet-5-5`, repo `38f1084`): 3 PASS, 2 FAIL, all with both expected agents, router executed, tests and build passing.

The prompt said "pageSize capped at 50". The agents read it two ways: clamp to 50 (runs C-1, C-4, which the independent probe, expecting a 400 above 50, marked FAIL) or reject above 50 (C-2, C-3, C-5). Both readings are defensible, so the two FAILs are a benchmark specification problem, not a workflow failure. The prompt now states "return 400 VALIDATION_ERROR for invalid values and for a pageSize above 50". Records are kept unedited and are not part of any summary.
