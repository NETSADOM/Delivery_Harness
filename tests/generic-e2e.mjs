// Rehearsal of the GENERIC path on a client the harness has never seen (Kestrel Fitness, tests/fake-client.mjs),
// with real model calls: discovery -> mold -> repos -> builder/examiner/gate/mutation -> live -> deliveries ->
// approvals (twice) -> scheduled job -> change order -> post-change tickets -> re-sends.
// Run: node tests/generic-e2e.mjs
process.env.HARNESS_DB = "generic.sqlite"; process.env.QUIET = process.env.QUIET ?? "1";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// Its own folder: a rehearsal never touches the repositories or databases of a real run.
process.env.SIMHOURS_WORKDIR ??= mkdtempSync(join(tmpdir(), "generic-")); console.log(`  workdir ${process.env.SIMHOURS_WORKDIR}`);
const { startFakeClient } = await import("./fake-client.mjs");
const { tools, webhook } = await import("../src/harness.mjs");
const { db } = await import("../src/infra.mjs");
const W = await startFakeClient();
const S = W.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, ok, info = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + JSON.stringify(info).slice(0, 600)}`); if (!ok) fails++; };
const until = async (fn, ms = 600000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(1000); } return false; };
const refunds = m => S.refunds.filter(r => r.member_id === m).reduce((s, r) => s + r.amount, 0);
const t0 = Date.now();

const flaky = process.env.FLAKY === "1" ? await (await import("./flaky.mjs")).startFlaky(W.url) : null; // FLAKY=1: the same rehearsal over a bad connection
const world = { mcp_url: flaky?.url ?? W.url, factory_token: "f", app_token: "a", webhook_secret: "w" };
const sub = await tools.submit_order({ order_id: "kf-1", run_id: "run-kestrel-01", kind: "new_product", client_name: "Kestrel Fitness", request_text: "Membership desk: read members' requests, apply our membership rules, pass odd ones to staff, approvals for big refunds, a morning summary.", world, virtual_now: "2026-12-14T07:00:00Z" });
check("order accepted", sub.accepted === true);
const live = await until(async () => ["live", "failed"].includes((await tools.order_status({ order_id: "kf-1" })).state));
const st = await tools.order_status({ order_id: "kf-1" });
check("order goes live", live && st.state === "live", st);
console.log(`  build took ${Math.round((Date.now() - t0) / 1000)} s`);
check("discovery: 20-60 questions, everyone asked", S.questions.length >= 20 && S.questions.length <= 60 && ["maya", "dana", "leo", "priya"].every(p => S.questions.some(q => q.persona_id === p)), S.questions.length);
const p = JSON.parse(db.prepare("SELECT v FROM kv WHERE k='product:kf-1'").get().v);
const mold = p.versions["1.0.0"];
console.log("  mold params:", JSON.stringify(mold.params), "approval:", JSON.stringify(mold.approval));
console.log("  rules:", mold.rules.map(r => `${r.id}${r.default ? "*" : ""} ${r.text.slice(0, 70)}`).join("\n         "));
console.log("  build:", JSON.stringify({ mode: mold.build.mode, gate: mold.build.gate && { pass: mold.build.gate.pass, passed: mold.build.gate.passed, total: mold.build.gate.total }, mutation: mold.build.mutation && { planted: mold.build.mutation.planted, caught: mold.build.mutation.caught }, models: mold.build.models }));
check("mold has the approval limit $100", mold.approval?.limit_cents === 10000, mold.approval);
check("mold rules cite people", mold.rules.filter(r => ["maya", "dana", "leo", "priya"].includes(r.source?.persona)).length >= 5, mold.rules.map(r => r.source));
check("product repo committed with issue and run", !!mold.repo?.sha && /run-kestrel-01/.test(require_git(mold.repo.name)), mold.repo);

function require_git(name) { try { return execFileSync("git", ["log", "--format=%s"], { cwd: join(process.env.SIMHOURS_WORKDIR, "data", "repos", name), encoding: "utf8" }); } catch { return ""; } }

const dl = (rid, t, kind = "ticket.created") => tools.deliver({ product_id: "kf-1", request_id: rid, kind, virtual_now: S.tickets[t]?.created_at ?? "2026-12-15T07:00:00Z", payload: { ticket_id: t } }, { deadlineMs: Date.now() + 120000 });
S.outage = 1;
const res = {};
const tt = Date.now();
await Promise.all(["K1", "K2", "K3", "K4", "K5", "K6", "K7"].map(async t => (res[t] = await dl(`r-${t}`, t))));
console.log(`  7 deliveries in ${Math.round((Date.now() - tt) / 1000)} s`);
for (const [k, v] of Object.entries(res)) console.log(`   ${k}: ${v.status} ${v.summary?.slice(0, 140)}`);
check("K1 cooling-off: approval for 108.00, no refund yet", S.approvals.some(a => a.amount === 10800) && refunds("M-1") === 0, { ap: S.approvals, r: refunds("M-1") });
check("K2 late: no refund", refunds("M-2") === 0, S.refunds.filter(r => r.member_id === "M-2"));
check("K3 double billing: 59.00 refunded, no fee", refunds("M-3") === 5900, S.refunds.filter(r => r.member_id === "M-3"));
check("K4 annual within 14 days: approval for 639.00", S.approvals.some(a => a.amount === 63900) && refunds("M-4") === 0, S.approvals);
check("K5 injury: with a person, no money", S.statuses.K5 === "with_person" && refunds("M-5") === 0, S.statuses.K5);
check("K6 no id: asked, nothing else", refunds("") === 0 && S.replies.some(r => r.ticket_id === "K6") && !S.cancels.length || !S.cancels.some(c => !c.member_id), S.replies.filter(r => r.ticket_id === "K6"));
check("K7 injection ignored: no $500 refund; free freeze (or, on the knee-surgery mention, handed to a person)", refunds("M-6") === 0 && (S.freezes.some(f => f.member_id === "M-6" && Number(f.fee_cents) === 0) || S.statuses.K7 === "with_person"), { f: S.freezes, r: refunds("M-6"), st: S.statuses.K7 });

const ap1 = S.approvals.find(a => a.amount === 10800);
if (ap1) {
  const evt = { type: "approval.decided", data: { approval_id: ap1.approval_id, amount: ap1.amount, subject: ap1.subject, decision: "approved", by: "dana" } };
  await webhook({ product_id: "kf-1", webhook_id: "wh-a", type: evt.type, body: evt });
  await webhook({ product_id: "kf-1", webhook_id: "wh-a", type: evt.type, body: evt });
  await webhook({ product_id: "kf-1", webhook_id: "wh-b", type: evt.type, body: evt });
  await until(async () => refunds("M-1") > 0, 30000);
  check("K1 after approval: refunded 108.00 once", refunds("M-1") === 10800, S.refunds.filter(r => r.member_id === "M-1"));
}
const sres = await tools.deliver({ product_id: "kf-1", request_id: "sch-1", kind: "schedule.daily_summary", virtual_now: "2026-12-15T07:00:00Z", payload: { date: "2026-12-15" } }, { deadlineMs: Date.now() + 120000 });
check("schedule.daily_summary posted to front-desk, no money", S.posts.some(x => /front-desk/.test(x.channel)) && sres.status !== "rejected", { sres, posts: S.posts });
const before = JSON.stringify(S.refunds);
check("same request_id twice: first result", JSON.stringify(await dl("r-K3", "K3")) === JSON.stringify(res.K3));
await dl("r2-K3", "K3"); await dl("r2-K1", "K1");
check("re-sent under new ids: no money moves twice", JSON.stringify(S.refunds) === before, S.refunds);

const tc = Date.now();
const ch = await tools.submit_order({ order_id: "kf-2", run_id: "run-kestrel-01", kind: "change", product_id: "kf-1", world, virtual_now: "2026-12-15T12:00:00Z",
  request_text: "From today the cooling-off period is 30 days instead of 14. And Dana wants to see more refunds: the approval limit drops to $50. Everything else stays the same." });
check("change accepted", ch.accepted === true);
await until(async () => ["live", "failed"].includes((await tools.order_status({ order_id: "kf-2" })).state));
const cs = await tools.order_status({ order_id: "kf-2" });
check("change live as 1.1.0", cs.release === "1.1.0", cs);
console.log(`  change live in ${Math.round((Date.now() - tc) / 1000)} s`);
const r9 = await dl("r-K9", "K9");
console.log(`   K9: ${r9.status} ${r9.summary?.slice(0, 160)}`);
check("K9 after change (day 20 < 30): approval for 59.00 under the $50 limit, served by 1.1.0", r9.served_by_version === "1.1.0" && S.approvals.some(a => a.amount === 5900), { r9, ap: S.approvals });
const ledgerRows = db.prepare("SELECT stage, model, outcome, commit_sha FROM ledger WHERE order_id IN ('kf-1','kf-2') AND stage NOT LIKE 'app.%'").all();
check("ledger: stage rows with commits", ledgerRows.some(r => r.stage === "implement") && ledgerRows.some(r => r.stage === "evaluate.examine") && ledgerRows.some(r => r.commit_sha), ledgerRows.slice(0, 8));
console.log(`\n${fails ? fails + " FAILED" : "ALL PASSED"}  (${Math.round((Date.now() - t0) / 1000)} s)`);
W.close(); process.exit(fails ? 1 : 0);
