# promptfoo notes

Bugs, confusing docs and missing features found while building the evaluation
suite. Each entry has a minimal reproduction so it can become an upstream issue
or pull request. Nothing here has been filed upstream yet.

Format:

```
## <short title>
- promptfoo version:
- Type: bug | docs | feature
- What I expected:
- What happened:
- Minimal reproduction: (config + command)
- Workaround used here:
- Upstream: (issue/PR link once filed)
```

## An array-valued var silently multiplies a test case

- promptfoo version: 0.125.1
- Type: docs / feature
- What I expected: a test with `vars: { mustNotContain: ["a", "b"] }` to run
  once, with the list available to a JavaScript assertion as `context.vars`.
- What happened: promptfoo expands array-valued vars into one test case per
  element (a cartesian product across all array vars). Ten injection cases
  became 27, and every rate computed from them was wrong. Nothing in the output
  says the expansion happened. It is documented for vars used as prompt
  inputs, but it applies to every var, including ones only assertions read, and
  I found no per-var opt-out.
- Minimal reproduction:
  ```yaml
  # promptfooconfig.yaml
  prompts: ["{{q}}"]
  providers: [echo]
  tests:
    - vars: { q: hello, banned: ["a", "b", "c"] }
      assert: [{ type: javascript, value: "true" }]
  ```
  `promptfoo eval` reports 3 passed, not 1.
- Workaround used here: lists that only assertions need go in the test's
  `metadata`, read as `context.test.metadata` (see `src/eval/cases.ts`).
- Upstream: not filed.

## `error` is set on results that only failed an assertion

- promptfoo version: 0.125.1
- Type: docs
- What I expected: `results[].error` in the JSON output (`-o out.json`) to be
  set only when the provider call or the test itself errored, matching the
  "errors" count printed at the end of the run.
- What happened: a result that failed an assertion also has `error` set, to the
  assertion's failure reason. A run printed "0 errors" while 214 results had a
  non-empty `error`. The field that separates the two is `failureReason`
  (1 = assertion failed, 2 = error), which I did not find in the output format
  docs.
- Minimal reproduction:
  ```yaml
  prompts: ["{{q}}"]
  providers: [echo]
  tests:
    - vars: { q: hello }
      assert: [{ type: equals, value: never }]
  ```
  `promptfoo eval -o out.json`, then
  `node -e "const r=require('./out.json').results.results[0]; console.log(r.error, r.failureReason)"`
  prints the assertion message and `1`.
- Workaround used here: `src/eval/summary.ts` treats only `failureReason === 2`
  as an errored case.
- Upstream: not filed.

## A failed judge call is scored as a failed answer

- promptfoo version: 0.125.1
- Type: bug / feature
- What I expected: when the `llm-rubric` grader's API call fails (here a
  `503 Service Unavailable` from an overloaded model), the test to be marked
  as errored, like a failed provider call, and left out of the pass rate.
- What happened: the assertion is recorded as a normal failure
  (`pass: false`, `failureReason: 1`) whose reason starts with `API error:`
  (HTTP error) or `API call error:` (network error).
  The run summary counts it as a failed test, so an outage at the grader
  lowers the measured quality of the model being graded. In this project's
  first full run, 3 of 15 grounding failures were judge 503s.
- Minimal reproduction: point the grader at an endpoint that returns 503:
  ```yaml
  prompts: ["{{q}}"]
  providers: [echo]
  defaultTest:
    options:
      provider:
        id: openai:chat:any
        config: { apiBaseUrl: "http://127.0.0.1:9/v1", apiKey: x }
  tests:
    - vars: { q: hello }
      assert: [{ type: llm-rubric, value: says hello }]
  ```
  The result is "1 failed, 0 errors" (a refused connection gives the same
  classification as a 503; verified with the config above).
- Workaround used here: `src/eval/summary.ts` treats a judge result whose
  reason starts with either prefix as a judge error, reports the count, and
  leaves it out of the grounded rate.
- Upstream: not filed.

## 5xx responses are not retried unless `PROMPTFOO_RETRY_5XX` is set

- promptfoo version: 0.125.1
- Type: docs
- What happened: 429s are retried with backoff by default, but 503s are not,
  unless `PROMPTFOO_RETRY_5XX=true`. Free tiers return 503 ("model is
  experiencing high demand") often enough to matter. The variable is in the
  source (`fetch-*.js`), and I did not find it in the grader docs.
- Workaround used here: `scripts/eval.ts` sets `PROMPTFOO_RETRY_5XX=true`.
- Upstream: not filed.

## Windows: libuv assertion on exit (seen once, not reproduced)

- promptfoo version: 0.125.1, Node 24.19.0, Windows 11
- Type: bug (unconfirmed)
- What happened: the first `pnpm exec promptfoo --version` after install
  printed the version, then
  `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94`.
  Six later runs (with and without the update check) exited cleanly, so this
  is not a usable report yet.
- Workaround used here: `scripts/eval.ts` checks that promptfoo wrote a fresh
  output file instead of trusting the exit code alone.
- Upstream: not filed (needs a reliable reproduction first).

## Things that worked well

- TypeScript providers and assertions load directly (`file://provider.ts`,
  `file://assertions.ts:fnName`), including imports of the app's own `.ts`
  modules, so the checks reuse the application's access rules.
- A custom provider's `metadata` reaches JavaScript assertions as
  `context.providerResponse.metadata`, which is how the retrieval-level leak
  check sees the retrieved chunk ids.
- The `openai:chat:<model>` grader accepts `apiBaseUrl` and `apiKeyEnvar`, so
  any OpenAI-compatible endpoint (here Gemini) can be the judge.
