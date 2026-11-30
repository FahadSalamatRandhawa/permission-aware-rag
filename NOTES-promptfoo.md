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
