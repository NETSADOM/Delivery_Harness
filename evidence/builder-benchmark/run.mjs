// Builder benchmark: a model writes decide() from stored rules, and the examiner's stored checks score it.
//   node evidence/builder-benchmark/run.mjs                                   score the code already in this folder (no model call)
//   node evidence/builder-benchmark/run.mjs <nv|gm|or> <model> [seconds]      ask a model and save its code here (default 65 seconds)
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../.."), product = join(root, "products/larkspur-pantry-2756c564");
const [provider, model, seconds = "65"] = process.argv.slice(2);
const json = f => JSON.parse(readFileSync(join(product, f), "utf8"));
const mold = json("mold-1.0.0.json"), { cases } = json("checks-1.0.0.json");

// A temporary work folder keeps the harness's own database out of this.
Object.assign(process.env, { QUIET: "1", NO_RELAY: "1", HARNESS_DB: "benchmark.sqlite", SIMHOURS_WORKDIR: mkdtempSync(join(tmpdir(), "bench-")) });
if (provider) {
  const env = Object.fromEntries(readFileSync(join(root, ".env"), "utf8").split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l))
    .map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
  const [url, key] = {
    nv: ["https://integrate.api.nvidia.com/v1", env.NVIDIA_API_KEY],
    gm: ["https://generativelanguage.googleapis.com/v1beta/openai", env.GEMINI_API_KEY],
    or: ["https://openrouter.ai/api/v1", env.OPENROUTER_API_KEY],
  }[provider];
  Object.assign(process.env, { SIMHOURS_MODEL_OPENAI_BASE_URL: url, SIMHOURS_MODEL_API_KEY: key, SIMHOURS_MODEL: model, SIMHOURS_MODEL_STRONG: model, SIMHOURS_MODEL_ALT: model, SIMHOURS_BUDGET_USD: "99" });
  const limit = Number(seconds) * 1000, send = fetch;
  globalThis.fetch = (u, o) => {
    if (!o?.body || !/completions/.test(u)) return send(u, o);
    const body = { ...JSON.parse(o.body), ...(provider === "nv" ? { chat_template_kwargs: { enable_thinking: false, thinking: false } } : { reasoning_effort: "low" }) };
    return send(u, { ...o, body: JSON.stringify(body), signal: AbortSignal.timeout(limit) });
  };
  setTimeout(() => { console.log(`${model}: no answer within ${seconds} s`); process.exit(1); }, limit + 5000);
}
const { implement, load, runChecks } = await import(pathToFileURL(join(root, "src/gen/build.mjs")));
const score = async source => { const r = runChecks(await load(source), cases, undefined, mold.actions); return `${r.passed}/${r.total}`; };

if (provider) {
  const r = await implement(mold, { orderId: "benchmark", product: "benchmark" }), file = `bench-${model.replace(/\W+/g, "_")}.mjs`;
  if (r) writeFileSync(join(here, file), r.source);
  console.log(r ? `${file} ${await score(r.source)}` : `${model}: no code returned`);
} else for (const file of readdirSync(here).filter(f => /^bench-.*\.mjs$/.test(f))) console.log(file, await score(readFileSync(join(here, file), "utf8")));
process.exit(0);
