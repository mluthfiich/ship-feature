
## Blind second adjudication of `case-03` (subagent done, human `NOT RUN`)

An independent subagent filled the template; the result is [`adjudication-case-03-second.json`](adjudication-case-03-second.json) (agreement 4/4 topics, 11/11 occurrences, severity 1/2; same model family, not human). The steps below still apply to a human adjudicator.

[`adjudication-case-03.json`](adjudication-case-03.json) was written by one adjudicator who also wrote the fixture, so it is `PARTIALLY VERIFIED`. To close that gap, someone who did not write the fixture, the reviewer prompts, or that file fills in [`adjudication-case-03-blind-template.json`](adjudication-case-03-blind-template.json) from the snapshot and the raw reports in `runs/case-03/` only, without opening `adjudication-case-03.json`. Then:

1. Record the result as a separate file; do not edit the first adjudication.
2. Report agreement per topic and on the 9 valid / 2 unsupported occurrences (raw agreement, and Cohen's kappa only if there are enough items to make it meaningful; with 4 topics it is not).
3. Report the second adjudicated precision next to the protocol precision (18/29, 0.621), which does not change.
4. Where the two adjudicators disagree, keep both verdicts and say so; do not pick one silently.
