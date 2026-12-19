#!/usr/bin/env node
// Writes the code submission's records from the harness databases; every figure comes from a row.
//   node scripts/export.mjs <label>=<path to harness.sqlite> [...more]   (default: data/harness.sqlite)
// Produces: ledger/<label>.csv, conversations/<order>.md, deliveries/<run>.csv, RELEASES.md, RESULTS.md.
// Nothing here is typed by hand: re-running it on the same databases gives the same files.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const sources = (args.length ? args : ["live=data/harness.sqlite"]).map(a => { const [label, path] = a.includes("=") ? a.split("=") : ["live", a]; return { label, path }; });
for (const d of ["ledger", "conversations", "deliveries"]) mkdirSync(d, { recursive: true });
const csv = rows => { if (!rows.length) return ""; const cols = Object.keys(rows[0]); const q = v => v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v); return [cols.join(","), ...rows.map(r => cols.map(c => q(r[c])).join(","))].join("\n") + "\n"; };
const usd = x => `$${(x ?? 0).toFixed(6)}`;
const sec = ms => `${((ms ?? 0) / 1000).toFixed(1)} s`;

const releases = [], results = [];
for (const { label, path } of sources) {
  const db = new DatabaseSync(path, { readOnly: true });
  const has = t => !!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const cols = db.prepare("PRAGMA table_info(ledger)").all().map(c => c.name);
  const ledger = db.prepare(`SELECT id, at, product_id, order_id, stage, harness, model, tokens_in, tokens_out, cost_usd, ms, outcome, ref${cols.includes("commit_sha") ? ", commit_sha" : ""}${cols.includes("run_id") ? ", run_id" : ""} FROM ledger ORDER BY id`).all();
  writeFileSync(`ledger/${label}.csv`, csv(ledger));

  const kv = k => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? JSON.parse(r.v) : undefined; };
  const orders = db.prepare("SELECT order_id, run_id, kind, product_id, state, release, updated FROM orders WHERE order_id NOT LIKE 'check-%' ORDER BY updated").all();
  for (const o of orders.filter(o => o.kind !== "change")) {
    const t = kv(`transcript:${o.order_id}`);
    if (!t) continue;
    const answer = a => { try { return JSON.parse(a).data.reply; } catch { return a; } };
    writeFileSync(`conversations/${label}-${o.order_id}.md`, `# Discovery: ${o.order_id} (run ${o.run_id}, ${label})\n\n${t.length} questions. Each line is the question the harness asked and the reply recorded.\n\n` +
      t.map((x, i) => `${i + 1}. **${x.persona}**: ${x.question}\n   > ${String(answer(x.answer) ?? `(no answer: ${x.error})`).replace(/\n/g, " ")}`).join("\n") + "\n");
  }

  // Deliveries: request id, the version that served it, status, when it was answered, how long it took.
  const starts = Object.fromEntries(db.prepare("SELECT corr, MIN(at) at FROM trace WHERE event='deliver.start' GROUP BY corr").all().map(r => [r.corr, r.at]));
  const runOf = Object.fromEntries(orders.filter(o => o.kind !== "change").map(o => [o.product_id ?? o.order_id, o.run_id]));
  const dels = db.prepare("SELECT product_id, request_id, kind, response, version, created FROM deliveries ORDER BY created").all().filter(d => !/^check-/.test(d.request_id));
  const byRun = {};
  for (const d of dels) {
    const r = JSON.parse(d.response);
    const run = runOf[d.product_id] ?? "unknown";
    (byRun[run] ??= []).push({ request_id: d.request_id, kind: d.kind, served_by_version: d.version || r.served_by_version || "", status: r.status, answered_at: d.created, ms: starts[d.request_id] ? Date.parse(d.created) - Date.parse(starts[d.request_id]) : "", summary: (r.summary ?? "").slice(0, 200) });
  }
  for (const [run, rows] of Object.entries(byRun)) writeFileSync(`deliveries/${label}-${run}.csv`, csv(rows));

  // Releases: from what was sent to Sim Hours (mark_build_complete / report_change_live) and the build records.
  for (const e of db.prepare("SELECT at, corr, event, data FROM trace WHERE event IN ('mark_build_complete','report_change_live') ORDER BY id").all()) {
    const d = JSON.parse(e.data), o = orders.find(x => x.order_id === e.corr) ?? {};
    const r = d.r?.data ?? d.r ?? {};
    const prod = o.product_id ?? e.corr;
    const p = kv(`product:${prod}`);
    const v = r.version ?? o.release;
    const build = p?.versions?.[v]?.build;
    releases.push({ source: label, product: p?.versions?.[v]?.product ?? prod, version: v, commit: d.release?.commit_sha ?? p?.versions?.[v]?.repo?.sha ?? "(none sent)", time: e.at, run: o.run_id ?? p?.runId ?? "", order: e.corr, kind: e.event === "mark_build_complete" ? "first release" : "change",
      gate: build?.gate ? `${build.gate.passed}/${build.gate.total}` : (e.event === "mark_build_complete" ? "policy tests" : "policy tests"), mode: build?.mode ?? "hand-written desk (Wednesday)" });
  }

  // Results: per stage, per accepted change, per delivery (all summed from ledger rows).
  const stage = db.prepare("SELECT stage, COUNT(*) n, SUM(tokens_in) tin, SUM(tokens_out) tout, SUM(cost_usd) cost, SUM(ms) ms FROM ledger GROUP BY stage ORDER BY stage").all();
  const changes = orders.filter(o => o.kind === "change").map(o => ({ order: o.order_id, ...db.prepare("SELECT COUNT(*) n, SUM(cost_usd) cost, SUM(ms) ms FROM ledger WHERE order_id=?").get(o.order_id),
    wall: (() => { const a = db.prepare("SELECT MIN(at) a, MAX(at) b FROM trace WHERE corr=?").get(o.order_id); return a.a ? Date.parse(a.b) - Date.parse(a.a) : null; })() }));
  const perDel = dels.map(d => ({ id: d.request_id, ...db.prepare("SELECT COUNT(*) n, COALESCE(SUM(cost_usd),0) cost FROM ledger WHERE order_id=? OR (order_id IS NULL OR order_id='') AND ref=?").get(d.request_id, d.request_id), ms: starts[d.request_id] ? Date.parse(d.created) - Date.parse(starts[d.request_id]) : null }));
  const models = db.prepare("SELECT model, outcome, COUNT(*) n FROM ledger WHERE model != '' GROUP BY model, outcome ORDER BY model, n DESC").all();
  results.push({ label, path, stage, changes, perDel, models });
}

writeFileSync("RELEASES.md", `# Releases\n\nGenerated by scripts/export.mjs from the harness databases (the release records sent to Sim Hours, and the build records). Times are UTC.\n\n| Product | Version | Kind | Commit | Time | Sim Hours run | Order | Gate | Built as | Source DB |\n|---|---|---|---|---|---|---|---|---|---|\n` +
  releases.map(r => `| ${r.product} | ${r.version} | ${r.kind} | ${r.commit} | ${r.time} | ${r.run} | ${r.order} | ${r.gate} | ${r.mode} | ${r.source} |`).join("\n") + "\n");

let md = `# Results (figures)\n\nGenerated by scripts/export.mjs; every figure is a sum or count of rows in ledger/<source>.csv. Cost is the providers' list price × tokens\n(Gemini and NVIDIA were used on free tiers; models named anthropic/ and openai/ were paid through OpenRouter); "ms" is the sum of call times, not wall time, unless marked wall.\n`;
for (const r of results) {
  md += `\n## ${r.label} (${r.path})\n\n### Per stage\n\n| Stage | Calls | Tokens in | Tokens out | Cost | Time |\n|---|---|---|---|---|---|\n` + r.stage.map(s => `| ${s.stage} | ${s.n} | ${s.tin ?? 0} | ${s.tout ?? 0} | ${usd(s.cost)} | ${sec(s.ms)} |`).join("\n") + "\n";
  if (r.changes.length) md += `\n### Per accepted change\n\n| Change order | Ledger rows | Cost | Model time | Wall time (first to last trace) |\n|---|---|---|---|---|\n` + r.changes.map(c => `| ${c.order} | ${c.n} | ${usd(c.cost)} | ${sec(c.ms)} | ${c.wall == null ? "" : sec(c.wall)} |`).join("\n") + "\n";
  if (r.perDel.length) {
    const n = r.perDel.length, cost = r.perDel.reduce((s, d) => s + d.cost, 0), times = r.perDel.map(d => d.ms).filter(x => x != null).sort((a, b) => a - b);
    md += `\n### Per delivery\n\n${n} deliveries; model cost ${usd(cost)} in total, ${usd(cost / n)} per delivery; answer time median ${sec(times[Math.floor(times.length / 2)])}, max ${sec(times.at(-1))}. Per-delivery rows: deliveries/${r.label}-*.csv.\n`;
  }
  md += `\n### Model calls by outcome (routing evidence)\n\n| Model | Outcome | Calls |\n|---|---|---|\n` + r.models.map(m => `| ${m.model} | ${m.outcome} | ${m.n} |`).join("\n") + "\n";
}
writeFileSync("RESULTS.figures.md", md);
console.log(`wrote ledger/ (${sources.length}), conversations/, deliveries/, RELEASES.md (${releases.length} releases), RESULTS.figures.md`);
