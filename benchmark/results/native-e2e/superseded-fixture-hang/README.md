# Superseded runs: the seeded bug made the red test hang

Five Claude Code QUICK runs (`claude-sonnet-5-5`, repo `53fd987`, clean tree). All PASS, router executed, no module errors.

The fixture's seeded bug crashed the request handler inside the test process. In four runs the agent wrote its regression test first (a normal red step); that test never got a response, `npm test` hung until the agent tool's 120 s limit and was moved to the background, so about 120 s of the ~148 s latency is a hung command, not workflow cost. The fifth run fixed the code first (24 s). Latency (24 s vs ~148 s) therefore measures test order, not the workflow.

Tokens and cost in these records are valid (processed 84.5k–85.2k, \$0.15–0.17). Fix: the fixture's server now turns a handler exception into a 500, so the red test fails fast. Records are kept unedited and are not part of any summary.
