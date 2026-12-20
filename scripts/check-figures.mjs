// Recomputes the main figures in RESULTS.md from the files it cites, and checks that every file named in the documents exists.
// node scripts/check-figures.mjs   (no keys, no models, no network; exit code 1 when something does not match)
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";

const read = f => readFileSync(f, "utf8"), results = read("RESULTS.md"), rowOf = start => results.split("\n").find(x => x.startsWith(start));
const cells = row => (row ?? "").split("|").map(x => x.trim());
let bad = 0;
const report = (ok, text) => { if (!ok) bad++; console.log(`${ok ? "ok   " : "WRONG"} ${text}`); };

/** A small CSV reader: quoted cells may hold commas, quotes and line breaks. */
function csv(file) {
  const rows = [], text = read(file); let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.filter(r => r.length === head.length).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const cost = (rows, f = () => true) => rows.filter(f).reduce((s, x) => s + Number(x.cost_usd || 0), 0);

// 1. The table of runs, from deliveries/
for (const [run, id] of [["run1", "01a27c41"], ["run2", "01a27e91"], ["friday-run1", "01a28b87"], ["friday-run2", "01a28e70"], ["friday-run3", "01a29022"], ["friday-run4", "01a2915e"], ["friday-run5", "01a29180"]]) {
  if (!existsSync(`ledger/${run}.csv`)) continue;
  const d = csv(`deliveries/${readdirSync("deliveries").find(f => f.startsWith(`${run}-`))}`), n = (k, v) => d.filter(x => x[k] === v).length, c = cells(rowOf(`| ${id}`));
  const versions = `${n("served_by_version", "1.0.0")} / ${n("served_by_version", "1.1.0")}`, states = `${n("status", "handled")} / ${n("status", "deferred")}`;
  report(c[4] === String(d.length) && [versions, "see file"].includes(c[5]) && [states, "see file"].includes(c[6]), `${id}: ${d.length} deliveries, per version ${versions}, handled / deferred ${states}`);
}

// 2. Costs and refusals, from ledger/
const two = csv("ledger/friday-run2.csv"), three = csv("ledger/friday-run3.csv"), said = (what, text) => report(results.includes(text), `${what}: "${text}"`);
said("run 01a28e70, paid part and total", `$${cost(two, x => /^(anthropic|openai)\//.test(x.model)).toFixed(2)} of that run's $${cost(two).toFixed(2)}`);
said("run 01a29022, total", `The run cost $${cost(three).toFixed(2)} at list price`);
said("run 01a29022, NVIDIA refusals", `${three.filter(x => x.harness === "nvidia" && x.outcome === "http 429").length.toLocaleString("en-US")} calls as too many`);
said("run 01a28e70, credit ran out", two.find(x => x.outcome === "http 402")?.at.slice(11, 19) ?? "never");

const paid = csv("evidence/friday-run5/payments.csv").filter(x => x.result === "ok");
said("run 01a29180, payments", `${paid.length} payments, ${(paid.reduce((s, x) => s + Number(x.amount_cents), 0) / 100).toFixed(2)} in all`);

// Answer times: received before answered, in every run, and the medians named in the text.
const median = {};
for (const f of readdirSync("deliveries")) {
  const d = csv(`deliveries/${f}`).filter(x => x.ms !== ""), ms = d.map(x => Number(x.ms)).sort((a, b) => a - b), wrong = d.filter(x => Number(x.ms) < 0 || x.finished_at && x.finished_at < x.received_at).length;
  median[f.match(/^(friday-)?run\d/)[0]] = `${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)} s`;
  report(!wrong, `${f}: ${wrong} deliveries answered or finished before they were received`);
}
said("median answer, run 01a2915e", `The median answer took ${median["friday-run4"]} instead of ${median["friday-run3"]}`);
said("median answer, run 01a29180", `The median answer took ${median["friday-run5"]} instead of ${median["friday-run4"]}`);

// 3. Rehearsal tables, from the logs
for (const log of readdirSync("evidence/rehearsals").filter(f => /^(boxes|generic|clinic)-\d+\.log$/.test(f))) {
  const t = read(`evidence/rehearsals/${log}`), name = log.slice(0, -4), p = (t.match(/^PASS/gm) ?? []).length, f = (t.match(/^FAIL/gm) ?? []).length, row = rowOf(`| ${name} `), c = cells(row);
  report(Boolean(row) && Number(c[2]) === p && Number(c[3]) === f, `${name}: log has ${p} passed, ${f} failed; RESULTS.md says ${row ? `${c[2]}, ${c[3]}` : "nothing"}`);
}

// 4. Files named in the documents. These few live in the product repositories instead.
const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split("\n"), elsewhere = /^(set-aside\.json|ISSUES\.md|build\/|mold\.json)/;
for (const doc of ["README.md", "DESIGN.md", "CLAIMS.md", "RESULTS.md", "evidence/scores.md"]) {
  const missing = [...read(doc).matchAll(/`([\w.\-/*]+\.(?:mjs|md|csv|json|log|txt|png))`/g)].map(m => m[1])
    .filter(r => !elsewhere.test(r) && !files.some(f => new RegExp(`(^|/)${r.replace(/[.+]/g, "\\$&").replace(/\*/g, "[^/]*")}$`).test(f)));
  report(!missing.length, `${doc}: ${missing.length ? `names files that are not here: ${missing.join(", ")}` : "every file it names is here"}`);
}
console.log(bad ? `\n${bad} do not match` : "\nAll figures checked match their files");
process.exit(bad ? 1 : 0);
