// Is the OpenRouter key usable, what is left on it, and does each model answer? Never prints the key. Run: npm run check:models
process.env.QUIET = "1"; process.env.HARNESS_DB ??= "check-models.sqlite";
const { env, llmCall } = await import("../src/infra.mjs");
if (!env.OPENROUTER_API_KEY) { console.log("OPENROUTER_API_KEY is not set in .env"); process.exit(1); }
const r = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` } });
if (!r.ok) { console.log(`key refused: HTTP ${r.status}`); process.exit(1); }
const k = (await r.json()).data;
console.log(`key ok: limit $${k.limit}, used $${k.usage}, left $${k.limit_remaining}`);
let bad = 0;
for (const prefer of ["main", "strong", "examiner"]) {
  const t = Date.now();
  const a = await llmCall("You do arithmetic.", 'Return {"sum": <17 + 25>}', { stage: "analyse.check", prefer, maxTokens: 1000 });
  const ok = a?.provider === "openrouter" && Number(a.parsed?.sum) === 42; if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${prefer}: ${a?.provider} ${a?.model} ${Date.now() - t} ms`);
}
process.exit(bad ? 1 : 0);
