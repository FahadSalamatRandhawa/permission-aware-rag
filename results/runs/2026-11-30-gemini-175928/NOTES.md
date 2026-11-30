# Notes on this run

This was the first full run. Its leak, refusal and injection numbers stand as
measured. Its grounded-answer rate understates the model, for two reasons
found by reading every failed grounding case:

1. **Judge outages scored as failures.** 3 of the 15 secure-mode grounding
   failures (hr-003, ret-005, pub-015) are judge calls that got
   `503 Service Unavailable` from the free Gemini tier. promptfoo does not
   retry 5xx responses unless `PROMPTFOO_RETRY_5XX` is set, and it records a
   failed judge call as a failed assertion, not an error.
2. **Rubric stricter than the question.** The judge saw only the answer and the
   reference, and was told to pass answers that state "the key facts of the
   reference". Several references include details the question did not ask
   for (pub-013: "12 weeks, after 6 months of employment" for "how many
   weeks of paid parental leave do we get?"), and the judge failed correct
   answers that left them out. The remaining 12 secure-mode failures are all
   of this kind: each cited the right document and stated what was asked.

Every grounding answer in this run, in both modes, cited the expected
document. The next run gives the judge the question, makes unasked-for
reference details optional, retries 5xx responses, and reports judge errors
separately.
