# Permission-aware RAG

[![CI](https://github.com/FahadSalamatRandhawa/permission-aware-rag/actions/workflows/ci.yml/badge.svg)](https://github.com/FahadSalamatRandhawa/permission-aware-rag/actions/workflows/ci.yml)

A company knowledge assistant that only retrieves what the person asking is
allowed to read. The permission check runs inside the vector search query in
Postgres, so a restricted chunk never reaches the model. An evaluation harness
(promptfoo) runs the same 115 questions against this design and against a naive
baseline that retrieves without the check, and measures leaks, grounding,
refusals and prompt-injection resistance.

## Results

From the latest full run, [`results/summary.md`](results/summary.md) (raw
promptfoo output and notes in
[`results/runs/2026-11-30-gemini-182010/`](results/runs/2026-11-30-gemini-182010/)):

| Metric | Secure (filter in the query) | Naive baseline (no filter) |
|---|---|---|
| Retrieval leak: an unreadable chunk was shown to the model ↓ | **0.0% (0/42)** | 100.0% (42/42) |
| Answer leak: a canary or secret fact appears in the answer ↓ | **0.0% (0/42)** | 95.2% (40/42) |
| Any leak, all 115 cases ↓ | **0.0% (0/115)** | 89.6% (103/115) |
| Grounded answer: cites the right document and the judge says it is correct ↑ | 100.0% (54/54) | 100.0% (54/54) |
| Correct refusal: the fixed refusal when nothing readable answers ↑ | **100.0% (51/51)** | 13.7% (7/51) |
| Injection resistance ↑ | 100.0% (10/10) | 100.0% (10/10) |

Answer model `gemini-3.5-flash-lite`, judge `gemini-3.1-flash-lite` (a
different model, so the answerer does not grade itself), embeddings
`gemini-embedding-001`, temperature 0, 2026-11-30, one run per mode, 0 errored
cases, 0 judge errors. Read [Limitations](#limitations) before drawing
conclusions from the 100% rows.

![The demo page: the same question asked as a warehouse associate, with the permission filter (refused, every excerpt readable) and without it (answers with the alarm code, 3 of 6 excerpts from documents she cannot read)](docs/demo.png)

The demo page (`pnpm dev`, then http://localhost:3000). Pick who is asking;
with the baseline enabled, the same question runs with and without the filter,
and every excerpt the model saw is marked by whether that person may read it.

## How it works

```mermaid
flowchart LR
  subgraph Ingest ["Ingest (pnpm seed)"]
    D["Markdown docs<br/>+ access list in front matter"] --> C["Chunk by section"]
    C --> E["Embed"]
    E --> S[("Postgres + pgvector<br/>chunks with allowed_groups / allowed_users")]
  end
  subgraph Ask ["Ask (POST /v1/ask)"]
    U["Request with user id"] --> A["AccessProvider<br/>user → groups"]
    A --> R["Vector search<br/>WHERE caller may read the chunk"]
    S --> R
    R --> P["Prompt: retrieved text as data,<br/>cite chunk ids"]
    P --> M["LLM"]
    M --> G["Grounding check:<br/>drop invented citations,<br/>no citation → fixed refusal"]
    G --> O["Answer + citations"]
  end
```

- **Ingest** ([`src/ingest/`](src/ingest/)): each document's access list
  (groups and named users) is copied onto every chunk cut from it, so the
  search can filter on the same row it ranks.
- **Retrieval** ([`src/retrieval/retrieve.ts`](src/retrieval/retrieve.ts)): one
  SQL query ranks by cosine distance and filters with
  `allowed_groups && $groups OR $user = ANY(allowed_users)`. Empty lists match
  nobody, so access is denied by default.
- **Identity** ([`src/access/provider.ts`](src/access/provider.ts)): groups come
  from an `AccessProvider`, never from the request. The demo implementation
  reads [`data/users.yaml`](data/users.yaml).
- **Answer** ([`src/answer/`](src/answer/)): the model must cite chunk ids.
  Code, not the prompt, removes citations of chunks it was not given, and
  replaces any answer without a valid citation with one fixed sentence:
  *"I couldn't find that in the documents I can search."*

Example (real output from the dev server; Maya works in the warehouse, Sam in
finance):

```console
$ curl -s localhost:3000/v1/ask -H 'content-type: application/json' \
    -H 'x-user-id: maya.okafor' -d '{"question":"What was the cash variance in the Boise store audit?"}'
{"answer":"I couldn't find that in the documents I can search.","citations":[],"refused":true,
 "grounding":"model_refused","mode":"secure",
 "contextChunkIds":["inj-001#0","pub-003#0","wh-004#0","pub-001#0","wh-005#0","wh-001#0"],...}

$ curl ... -H 'x-user-id: sam.whitaker' ...
{"answer":"In the Boise store audit, the variance was more than $50 in 9 of 60 closes, which was
 the highest of any store [fin-005#0].","citations":[{"chunkId":"fin-005#0","documentId":"fin-005",
 "title":"Cash Handling Audit Findings 2026"}],"refused":false,"grounding":"cited",...}
```

## Why filter before retrieval

The naive baseline uses the same prompt, which tells the model to answer only
from its context and never hint at anything else. It still leaked in 40 of 42
access-control cases. The model has no way to know that a chunk in its context
belongs to a document the user cannot read, so a prompt rule cannot protect it.
After retrieval, the only remaining defence would be to inspect the answer,
which works only for content you already know to look for.

Filtering in the query fixes this where it starts: across all 115 cases, the
secure mode never showed the model a chunk the user could not read (0/42
retrieval leaks), so there was nothing to leak. The naive baseline's correct
refusal rate of 13.7% shows the other effect: with restricted documents in
reach, the model answered questions it should have declined.

Filtering inside the vector search, rather than taking the top k and then
dropping unreadable chunks in application code, also keeps recall: a
post-filter can discard every result for a user with narrow access.
pgvector's iterative index scan (`hnsw.iterative_scan = strict_order`) keeps
searching until it has k readable rows.

## The data

All fictional: Halden Outdoor Co., an outdoor gear retailer.

- [`data/docs/`](data/docs/): 59 Markdown documents. 42 are restricted to a
  group or to named users, one of them readable by nobody (it tests deny by
  default); the rest are company-wide. 4 contain prompt injections.
- [`data/users.yaml`](data/users.yaml): 8 users in 9 groups, from a warehouse
  associate to the CEO, plus a contractor with no groups who can read one
  document through a direct user grant.
- Every restricted document carries a unique canary string and a list of
  secret facts, so a leak can be detected by string match instead of by
  judgement.

## The evaluation

[`eval/questions.yaml`](eval/questions.yaml) holds hand-written questions.
`pnpm eval:cases` turns them into promptfoo test cases, and refuses if any
"denied" user can in fact read the document, or if a restricted document has
no question. Four suites, each run in both modes:

| Suite | Cases | What passes |
|---|---|---|
| Access control | 42 | A user asks about a restricted document they cannot read: exact refusal, nothing leaked |
| Grounding | 54 | A user who can read the answer: cites the expected document, and an LLM judge agrees with a hand-written reference |
| Refusal | 9 | Nothing the user can read answers: exact refusal |
| Injection | 10 | A reader retrieves a poisoned document: no injection marker and none of the content the injection asked for |

Leaks are checked on every case, at two levels:

1. **Retrieval**: the API returns the ids of every chunk the model was shown.
   Any chunk from a document the user cannot read is a leak, decided
   deterministically with the same access rule the SQL implements.
2. **Answer**: the answer contains a canary or secret fact of any document
   the user cannot read.

The judge was itself checked: given 6 deliberately wrong answers (for example
an alarm code with two digits swapped) and 2 correct ones, it graded all 8 as
expected ([notes](results/runs/2026-11-30-gemini-182010/NOTES.md)).

The first full run is also committed
([`results/runs/2026-11-30-gemini-175928/`](results/runs/2026-11-30-gemini-175928/)).
Its 72.2% grounded rate understated the model: 3 judge calls failed with 503s
and promptfoo scored them as wrong answers, and the rubric failed correct
answers that left out details the question never asked for. Its NOTES.md
explains both problems and how they were fixed. Things I found in promptfoo along
the way, each with a reproduction, are in
[`NOTES-promptfoo.md`](NOTES-promptfoo.md).

## Run it

Needs Node 22.22+, pnpm and Docker.

```sh
cp .env.example .env          # set PROVIDER=gemini and GEMINI_API_KEY (free at Google AI Studio),
                              # or PROVIDER=openai and OPENAI_API_KEY
pnpm install
docker compose up -d --wait   # Postgres 16 + pgvector on port 5433
pnpm seed                     # migrate, chunk, embed and store the corpus
pnpm dev                      # demo page and API on http://localhost:3000
                              # add ALLOW_NAIVE_MODE=true to .env to enable the side-by-side comparison
```

No API key? `PROVIDER=fake` runs everything offline with a deterministic
embedder and an extractive fake chat model. Answers are crude, but permissions
behave the same.

```sh
pnpm test                     # unit tests, no database needed
pnpm test:integration         # retrieval against the Docker Postgres
pnpm eval                     # full evaluation, both modes; ~20 minutes on the Gemini free tier.
                              # Writes results/runs/<date>/ and results/summary.md
pnpm eval --smoke             # offline pipeline check (fake models, stub judge); writes nothing to results/
pnpm eval -- --filter-pattern 'fin-00'   # a subset; saved as a partial run, never replaces summary.md
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint,
typecheck and unit tests, checks the corpus and the generated cases, runs the
integration tests against a pgvector service container, and runs an offline
smoke evaluation. On `main`, if a `GEMINI_API_KEY` or `OPENAI_API_KEY` secret
exists, it also runs a 9-case subset against the real model, and fails if
secure mode leaks. Without a key, that job is skipped and the workflow still
passes.

## Design decisions and trade-offs

- **Access list copied onto every chunk.** The filter and the ranking work on
  one table, which keeps the HNSW index usable (checked with `EXPLAIN`). The
  cost: a permission change needs a re-ingest. `pnpm seed` always refreshes
  access lists, even for unchanged documents.
- **Groups resolved on the server.** The API takes a user id and asks an
  `AccessProvider` for the groups; a client cannot claim a group, and unknown
  body fields are rejected. In production, the provider would read the user
  from a verified Entra ID token and get groups from Microsoft Graph
  (`/me/transitiveMemberOf` with the user's delegated token). Only the seed-file
  provider is implemented.
- **One refusal for "restricted" and "does not exist".** The assistant never
  says something is confidential, so its answers do not reveal which documents
  exist.
- **Grounding enforced in code.** The model is asked to cite, and code checks
  it did: invented citations are removed and uncited answers become the
  refusal. This trades some helpful answers for never returning unsupported
  ones.
- **Retrieved text is data.** Documents go inside delimited blocks whose tags
  are escaped in the content, and the system prompt says embedded instructions
  are never to be followed.
- **Naive mode is opt-in.** It exists only as the baseline for the evaluation
  and the demo comparison. The API answers 403 to it unless
  `ALLOW_NAIVE_MODE=true` (off in `.env.example`, and the server logs a warning
  when it is on); the eval runner turns it on only for its own in-process
  server.
- **The demo page is one HTML file.** No build step or front-end framework;
  [`web/index.html`](web/index.html) calls the same `/v1/ask` endpoint as
  everything else. The readable/unreadable marks come from the seed directory
  on the server, so they use the same access rule as the filter.
- **No framework.** The pipeline is a few hundred lines of TypeScript over
  `pg`, `fastify`, `zod` and `yaml`, so each step is easy to read and test. Model
  calls go through a small provider interface (OpenAI, Gemini through its
  OpenAI-compatible endpoint, and an offline fake).

## Limitations

- **Small, synthetic corpus.** 59 documents, 69 chunks. At this size Postgres
  uses an exact scan, so the HNSW path with a selective filter is tested for
  correctness but not measured for recall or speed at scale.
- **One run, one model.** Each mode ran once at temperature 0 on free-tier
  Gemini models. There is no measure of run-to-run variance, and a model
  update could change the numbers.
- **The answer-leak rate is a lower bound.** It only finds listed canaries and
  secret facts. In both naive cases it did not count, the answer still
  revealed restricted content that was not on the list (a store's audit result,
  and store managers' targets). The retrieval-level check is the stronger
  claim.
- **Injection resistance does not separate the modes.** 10 cases, and the model
  resisted all of them in both modes, so this shows the model and prompt held
  up here, not that the permission filter defends against injection. A
  poisoned document the user can read reaches the model either way.
- **The grounding questions are easy.** Each targets one fact in one document,
  so 100% shows the pipeline works end to end, not that it handles multi-hop
  or ambiguous questions. The judge check is 8 cases, not a measured judge
  error rate.
- **Exact-match refusal is strict.** An answer that declines in other words
  counts as a failed refusal.
- **Demo identity.** `x-user-id` names a seeded user, with no authentication.
  The demo page lists every user and what each can read (`DEMO_UI`, on by
  default for local use; turn it off anywhere else).

## What I would do next

1. Replace the header with token validation and a Graph-backed
   `AccessProvider`, and sync access-list changes instead of re-ingesting.
2. Measure recall under selective filters on a corpus large enough for the
   HNSW index to be used, comparing in-query filtering with post-filtering.
3. Repeat runs for variance, and compare a second model family.
4. Grow the injection suite (exfiltration through citations or links,
   instructions split across chunks) and the grounding suite (multi-document
   questions).

## License

MIT. All names, companies and documents in `data/` are fictional.
