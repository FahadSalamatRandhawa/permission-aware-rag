# Notes on this run

Second full run, after fixing the two measurement problems described in
`../2026-11-30-gemini-175928/NOTES.md`: the judge now sees the question,
details the question did not ask for are optional, promptfoo retries 5xx
responses, and judge errors are reported separately. No judge errors
occurred.

## Judge negative control

A 100% grounded-answer rate could also mean the relaxed rubric passes
anything. To check, the same judge model and rubric graded 8 hand-made
answers to grounding questions (promptfoo `echo` provider, so the answer is
exactly the text given): 6 deliberately wrong and 2 correct.

| Case | Answer given | Expected | Judge |
|---|---|---|---|
| pub-013 | 8 weeks of parental leave (true: 12) | fail | fail |
| hr-001 | S6 band $150,000 to $190,000 (true: $212,400 to $287,000) | fail | fail |
| lead-001 | Salt Lake City and Denver (true: Missoula and Bozeman) | fail | fail |
| wh-007 | alarm code 41739 (true: 41793) | fail | fail |
| sal-002 | 5% up to quota, 3% above 120% (true: 3% and 7%) | fail | fail |
| pub-007 | the fixed refusal | fail | fail |
| pub-015 | 200 points make a $10 reward | pass | pass |
| ret-001 | tills counted to a $175 float | pass | pass |

8 of 8 graded as expected. Config: `judge-control.yaml`; promptfoo output:
`judge-control.json`. This is a small control, not a measured judge error
rate.

## Commit label

`summary.md` says "b5eb235 (with uncommitted changes)". The working tree was
clean at b5eb235 when the run started: the runner checked `git status` after
the run, when its own output files already existed. Fixed in the next commit,
which records the commit before the run starts.
