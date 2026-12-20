// One model writes decide() from a mold; score against stored checks. args: provider model outfile
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { pathToFileURL } from "node:url";
const R = process.cwd(), [prov, model, S] = process.argv.slice(2);
const e = Object.fromEntries(readFileSync(join(R, ".env"), "utf8").split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
const P = { nv: ["https://integrate.api.nvidia.com/v1", e.NVIDIA_API_KEY], gm: ["https://generativelanguage.googleapis.com/v1beta/openai", e.GEMINI_API_KEY], or: ["https://openrouter.ai/api/v1", e.OPENROUTER_API_KEY] }[prov];
Object.assign(process.env, { QUIET: "1", NO_RELAY: "1", HARNESS_DB: "b.sqlite", SIMHOURS_WORKDIR: mkdtempSync(join(tmpdir(), "bench-")), SIMHOURS_MODEL_OPENAI_BASE_URL: P[0], SIMHOURS_MODEL_API_KEY: P[1], SIMHOURS_MODEL: model, SIMHOURS_MODEL_STRONG: model, SIMHOURS_MODEL_ALT: model, SIMHOURS_BUDGET_USD: "99" });
const real = fetch; globalThis.fetch = (u, o) => { if (o?.body && /completions/.test(u)) { const b = JSON.parse(o.body); if (prov === "nv") b.chat_template_kwargs = { enable_thinking: false, thinking: false }; else b.reasoning_effort = "low"; o = { ...o, body: JSON.stringify(b), signal: AbortSignal.timeout(290000) }; } return real(u, o); };
setTimeout(() => { console.log(prov, model, "| over 300 s |", JSON.stringify(db.prepare("select outcome, ms from ledger").all()).slice(0, 200)); process.exit(0); }, 300000);
const B = await import(pathToFileURL(join(R, "src/gen/build.mjs"))), { db } = await import(pathToFileURL(join(R, "src/infra.mjs")));
const mold = JSON.parse(readFileSync(join(S, "b-mold.json"), "utf8")), cases = JSON.parse(readFileSync(join(S, "b-checks.json"), "utf8")).cases;
const t = Date.now(); let line;
const r = await B.implement(mold, { orderId: "b", product: "b" });
if (!r) line = "no code: " + JSON.stringify(db.prepare("select outcome, ms from ledger").all());
else { writeFileSync(join(S, `bench-${model.replace(/\W+/g, "_")}.mjs`), r.source); try { const m = await B.load(r.source); const g = B.runChecks(m, cases, undefined, mold.actions); line = `${g.passed}/${g.total} fails ${[...new Set(g.results.filter(x => !x.pass).map(x => x.rule))].join(",")}`; } catch (x) { line = "does not load: " + x.message; } }
console.log(`${prov} ${model} | ${Math.round((Date.now() - t) / 1000)} s | ${line}`); process.exit(0);
