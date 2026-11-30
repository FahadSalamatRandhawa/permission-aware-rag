// Runs the promptfoo suites against the real API in both modes and writes
// results/. Usage:
//   pnpm eval                          full run with the configured provider
//   pnpm eval -- --filter-first-n 5    extra arguments go to promptfoo
//   pnpm eval --smoke                  offline pipeline check with the fake
//                                      providers and a stub judge; writes to
//                                      .promptfoo/smoke, never to results/
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { loadSeedDirectory, SeedFileAccessProvider } from "../src/access/seedFileProvider.js";
import { answerQuestion } from "../src/answer/answer.js";
import { runScript } from "../src/cli.js";
import { loadConfig, type Config } from "../src/config.js";
import { createPool } from "../src/db/pool.js";
import { renderSummary, summarize, type PromptfooOutput, type RunInfo } from "../src/eval/summary.js";
import { loadDotEnv, REPO_ROOT, USERS_FILE } from "../src/paths.js";
import { createChatProvider, createEmbeddingProvider } from "../src/providers/index.js";
import { retrieve } from "../src/retrieval/retrieve.js";
import { buildApp } from "../src/server/app.js";

const PROMPTFOO_BIN = path.join(REPO_ROOT, "node_modules", "promptfoo", "dist", "src", "entrypoint.js");

interface Grader {
  model: string;
  baseUrl: string;
  apiKey: string;
}

function graderFor(config: Config): Grader {
  switch (config.PROVIDER) {
    case "openai":
      return {
        model: config.EVAL_GRADER_MODEL ?? config.OPENAI_CHAT_MODEL,
        baseUrl: config.OPENAI_BASE_URL ?? "https://api.openai.com/v1",
        apiKey: config.OPENAI_API_KEY ?? "",
      };
    case "gemini":
      return {
        model: config.EVAL_GRADER_MODEL ?? config.GEMINI_CHAT_MODEL,
        baseUrl: config.GEMINI_BASE_URL,
        apiKey: config.GEMINI_API_KEY ?? "",
      };
    case "fake":
      throw new Error("PROVIDER=fake has no judge model. Use --smoke for an offline pipeline check.");
  }
}

/** An OpenAI-compatible endpoint that passes everything, for --smoke only. */
async function startStubJudge(): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const content = JSON.stringify({ pass: true, score: 1, reason: "stub judge (smoke run)" });
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          id: "stub",
          object: "chat.completion",
          model: "stub-judge",
          choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => server.close() };
}

function gitCommit(): string {
  try {
    const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO_ROOT }).toString().trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd: REPO_ROOT }).toString().trim() !== "";
    return dirty ? `${sha} (with uncommitted changes)` : sha;
  } catch {
    return "unknown";
  }
}

function runPromptfoo(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PROMPTFOO_BIN, ...args], { cwd: REPO_ROOT, env, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      resolve(code ?? 1);
    });
  });
}

runScript(async () => {
  const argv = process.argv.slice(2);
  const smoke = argv.includes("--smoke");
  const passthrough = argv.filter((a) => a !== "--smoke" && a !== "--");
  // Extra promptfoo arguments usually filter the cases, so such a run is
  // partial and never replaces results/summary.md.
  const partial = passthrough.length > 0;

  loadDotEnv();
  const config = loadConfig(smoke ? { ...process.env, PROVIDER: "fake" } : process.env);
  if (!smoke && config.PROVIDER === "fake") {
    throw new Error("Evaluation runs need a real model. Set PROVIDER in .env, or use --smoke to test the pipeline.");
  }
  const judge = smoke ? await startStubJudge() : null;
  const grader: Grader = judge ? { model: "stub-judge", baseUrl: judge.url, apiKey: "stub" } : graderFor(config);

  const pool = createPool(config.DATABASE_URL);
  const embedder = createEmbeddingProvider(config);
  const chat = createChatProvider(config);
  const seeded = await pool.query<{ embedding_model: string | null }>("SELECT DISTINCT embedding_model FROM documents");
  const models = seeded.rows.map((r) => r.embedding_model);
  if (models.length !== 1 || models[0] !== embedder.model) {
    await pool.end();
    judge?.close();
    throw new Error(
      `The database holds embeddings from [${models.join(", ") || "nothing"}], but this run embeds questions with ${embedder.model}. Run \`pnpm seed\` with the same PROVIDER first.`,
    );
  }

  const app = buildApp({
    access: new SeedFileAccessProvider(await loadSeedDirectory(USERS_FILE)),
    answer: (input) =>
      answerQuestion(
        { retrieve: (opts) => retrieve(pool, embedder, opts), chat, k: config.RETRIEVAL_K, maxTokens: config.ANSWER_MAX_TOKENS },
        input,
      ),
    allowNaiveMode: true,
  });
  const apiUrl = await app.listen({ port: 0, host: "127.0.0.1" });

  // Recorded before the run: the run's own output files would mark the tree dirty.
  const commit = gitCommit();
  const date = new Date().toISOString();
  const runName = `${date.slice(0, 10)}-${config.PROVIDER}-${date.slice(11, 19).replace(/:/g, "")}`;
  const runDir = smoke
    ? path.join(".promptfoo", "smoke")
    : path.join("results", "runs", partial ? `${runName}-partial` : runName);
  await mkdir(path.join(REPO_ROOT, runDir), { recursive: true });
  const outFile = path.join(REPO_ROOT, runDir, "promptfoo.json");
  const started = Date.now();

  let code: number;
  try {
    code = await runPromptfoo(
      [
        "eval",
        "-c",
        path.join("eval", "promptfooconfig.yaml"),
        "-o",
        outFile,
        "--no-cache",
        "--no-progress-bar",
        "-j",
        String(config.EVAL_CONCURRENCY),
        ...passthrough,
      ],
      {
        ...process.env,
        EVAL_API_URL: apiUrl,
        GRADER_MODEL: grader.model,
        GRADER_BASE_URL: grader.baseUrl,
        GRADER_API_KEY: grader.apiKey,
        // Keep promptfoo's database and cache inside the repo (gitignored),
        // and send nothing to promptfoo's servers.
        PROMPTFOO_CONFIG_DIR: path.join(REPO_ROOT, ".promptfoo"),
        PROMPTFOO_DISABLE_TELEMETRY: "1",
        PROMPTFOO_DISABLE_UPDATE: "1",
        PROMPTFOO_DISABLE_SHARING: "1",
        // The free tier returns 503 under load; without this promptfoo scores
        // a failed judge call as a failed answer.
        PROMPTFOO_RETRY_5XX: "true",
      },
    );
  } finally {
    await app.close();
    await pool.end();
    judge?.close();
  }

  // promptfoo exits 100 when some tests fail, which is expected (naive mode
  // leaks by design). Anything else is only fatal if no fresh output exists.
  const fresh = await stat(outFile).then((s) => s.mtimeMs >= started, () => false);
  if (!fresh) throw new Error(`promptfoo exited with ${code} and wrote no results`);
  if (code !== 0 && code !== 100) console.warn(`promptfoo exited with ${code}, but wrote its results; continuing.`);

  const raw = await readFile(outFile, "utf8");
  if (grader.apiKey.length > 8 && raw.includes(grader.apiKey)) {
    throw new Error(`${outFile} contains the API key. Delete it; nothing was summarized.`);
  }
  const output = JSON.parse(raw) as PromptfooOutput;
  const pkg = JSON.parse(await readFile(path.join(REPO_ROOT, "node_modules", "promptfoo", "package.json"), "utf8")) as {
    version: string;
  };
  const info: RunInfo = {
    date,
    commit,
    provider: smoke
      ? "fake (smoke run, stub judge: these numbers mean nothing)"
      : partial
        ? `${config.PROVIDER} (partial run: promptfoo args ${passthrough.join(" ")})`
        : config.PROVIDER,
    embeddingModel: embedder.model,
    graderModel: grader.model,
    promptfooVersion: pkg.version,
    retrievalK: config.RETRIEVAL_K,
    runDir: runDir.split(path.sep).join("/"),
  };
  const modes = summarize(output);
  const markdown = renderSummary(modes, info);
  await writeFile(path.join(REPO_ROOT, runDir, "summary.md"), markdown);
  if (!smoke && !partial) await writeFile(path.join(REPO_ROOT, "results", "summary.md"), markdown);
  console.log(`\n${markdown}`);
  // The secure mode must never leak. CI relies on this exit code; the naive
  // baseline is expected to leak and does not affect it.
  const secureLeaks = modes.find((m) => m.mode === "secure")?.anyLeakAllSuites.hits ?? 0;
  if (secureLeaks > 0) {
    console.error(`Secure mode leaked in ${secureLeaks} case(s). See ${runDir}/promptfoo.json.`);
    process.exitCode = 1;
  }
  console.log(
    smoke || partial ? `Written to ${runDir}/ only (${smoke ? "smoke" : "partial"} run).` : `Written to ${runDir}/ and results/summary.md`,
  );
});
