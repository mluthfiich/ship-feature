# Superseded: runs whose `verification.methodology` was read incorrectly

Five QUICK and five COORDINATED Claude Code runs (`claude-sonnet-5-5`, commit `204f244`, all `PASS`).
The test-first reader treated a test run as failed only when the shell command exited non-zero. Agents ran
`npm test 2>&1 | tail -30`, whose exit status is `tail`'s (0), so real RED runs were recorded as passes and `redFirst`
read 1/10 instead of the 8/10 the raw traces show. Functional results (status, probes, tokens, latency, cost) are
unaffected, but the `methodology` fields are wrong.

The files are kept unedited and excluded from summaries. The reader now also detects failures in the test output
(`fail N`, `not ok`, `✖`), and the runs were repeated on the fixed commit.
