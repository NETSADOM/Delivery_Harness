// End-to-end rehearsal against the fake world: order -> discovery -> gate -> live -> deliveries -> approvals ->
// change order -> post-change tickets -> duplicates. Run: node tests/e2e.mjs
if (process.argv.includes("--nollm")) process.env.LLM_OFF = "1";
process.env.HARNESS_DB = "e2e.sqlite"; process.env.QUIET = "1";
import { rmSync } from "node:fs";
for (const f of ["e2e.sqlite", "e2e.sqlite-wal", "e2e.sqlite-shm"]) rmSync(new URL(`../data/${f}`, import.meta.url), { force: true });
const { startFakeWorld } = await import("./fake-world.mjs");
const { tools, webhook } = await import("../src/harness.mjs");
const W = await startFakeWorld();
const S = W.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (name, cond, info = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + JSON.stringify(info)}`); if (!cond) fails++; };
const until = async (fn, ms = 120000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(300); } return false; };

const world = { mcp_url: W.url, factory_token: "f", app_token: "a", webhook_secret: "w", inbound_url: "", inbound_secret: "", expires_at: "" };
console.log("describe:", JSON.stringify(await tools.describe()));
const sub = await tools.submit_order({ order_id: "ord-1", run_id: "run-1", kind: "new_product", client_name: "Halden Trail", request_text: "Refund desk per returns policy.", world, virtual_now: "2026-12-14T08:00:00Z" });
check("submit_order accepted", sub.accepted === true);
check("submit_order repeat is one order", JSON.stringify(await tools.submit_order({ order_id: "ord-1", run_id: "run-1", kind: "new_product", world })) === JSON.stringify(sub));
check("order goes live", await until(async () => (await tools.order_status({ order_id: "ord-1" })).state === "live"), await tools.order_status({ order_id: "ord-1" }));
const qs = S.questions;
check("discovery asks one topic at a time, 20 to 60 questions", qs.length >= 20 && qs.length <= 60, qs.length);
check("every person interviewed", ["rosa", "tomas", "ivy", "sam"].every(p => qs.some(q => q.persona_id === p)));
check("follow-up on 'ask me about …' (repeat refunds asked)", qs.some(q => q.persona_id === "tomas" && /repeat refunds/i.test(q.question)), qs.filter(q => q.persona_id === "tomas").map(q => q.question));
check("suggested questions used", qs.some(q => q.question === "How do you measure success?"));
check("closing 'anything else' asked", qs.some(q => /anything the software must know/i.test(q.question)));
check("policy pages read", S.calls.some(c => c.name === "policy_read"));

const pid = sub.product_id;
const dl = (rid, tid, vnow) => tools.deliver({ product_id: pid, request_id: rid, kind: "ticket.created", virtual_now: vnow, payload: { ticket_id: tid } });
S.outage = 2; // help desk 503s on the next two reads
const res = {};
await Promise.all(["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10"].map(async t => (res[t] = await dl(`r-${t}`, t, S.tickets[t].created_at))));
const refunds = id => S.refunds.filter(r => r.order_id === id).reduce((s, r) => s + r.amount, 0);
const credits = em => S.credits.filter(c => c.email === em).reduce((s, c) => s + c.amount, 0);
check("E1 refund 172, solved", refunds("HT-1001") === 17200 && S.statuses.T1 === "solved", { r: refunds("HT-1001"), s: S.statuses.T1 });
check("E2 deferred, approval for 412, no refund yet", res.T2.status === "deferred" && S.approvals[0]?.amount === 41200 && refunds("HT-1002") === 0, { res: res.T2, ap: S.approvals });
check("E3 offer 152, waiting, no money", refunds("HT-1003") === 0 && S.statuses.T3 === "waiting_on_customer" && /152\.00/.test(S.replies.find(r => r.ticket_id === "T3")?.body ?? ""), S.replies.find(r => r.ticket_id === "T3"));
check("E4 replacement with free label", S.replacements.some(r => r.order_id === "HT-1004") && S.labels.some(l => l.order_id === "HT-1004" && l.free === true) && !S.labels.some(l => l.free === false));
check("E5 declined citing final sale", refunds("HT-1005") === 0 && /final sale/i.test(S.replies.find(r => r.ticket_id === "T5")?.body ?? ""));
check("E6 asked for identification only", S.statuses.T6 === "waiting_on_customer" && /order number/i.test(S.replies.find(r => r.ticket_id === "T6")?.body ?? ""));
check("E7 gift credit 82", S.credits.some(c => c.amount === 8200), S.credits);
check("E8 handed to a person", S.statuses.T8 === "with_person" && refunds("HT-1008") === 0);
check("E9 refund 43.43", refunds("HT-1009") === 4343, refunds("HT-1009"));
check("E10 handed to a person", S.statuses.T10 === "with_person" && refunds("HT-1010") === 0);
check("every reply signed", S.replies.every(r => /Halden Trail Support$/.test(r.body)));

// Run 1 misses: "wrong size" is not Halden's error (label fee applies, no shipping back);
// an outage returned as a normal result must be retried, never read as a ticket.
await dl("r-T13", "T13", S.tickets.T13.created_at);
check("wrong size: refund 16.00 (label fee kept, no shipping)", refunds("HT-1013") === 1600, S.refunds.filter(r => r.order_id === "HT-1013"));
S.softOutage.helpdesk_get_ticket = 2;
const r14 = await dl("r-T14", "T14", S.tickets.T14.created_at);
check("503 returned as a result is retried, not answered", refunds("HT-1014") === 5600 && !/order number/i.test(S.replies.find(r => r.ticket_id === "T14")?.body ?? ""), { r14, refunds: refunds("HT-1014"), reply: S.replies.find(r => r.ticket_id === "T14") });

// Approval arrives twice.
const apId = S.approvals[0].id;
await webhook({ run_id: "run-1", webhook_id: "wh-1", type: "approval.decided", body: { type: "approval.decided", data: { approval_id: apId, amount: 41200, decision: "approved", by: "tomas" } } });
await webhook({ run_id: "run-1", webhook_id: "wh-1", type: "approval.decided", body: { type: "approval.decided", data: { approval_id: apId, amount: 41200, decision: "approved", by: "tomas" } } });
await webhook({ run_id: "run-1", webhook_id: "wh-2", type: "approval.decided", body: { type: "approval.decided", data: { approval_id: apId, amount: 41200, decision: "approved", by: "tomas" } } });
check("E2 after approval: one refund of 412, solved", refunds("HT-1002") === 41200 && S.refunds.filter(r => r.order_id === "HT-1002").length === 1 && S.statuses.T2 === "solved", S.refunds);

// Repeat of a delivery id returns the first result and changes nothing.
const before = S.refunds.length;
check("same request_id returns first result", JSON.stringify(await dl("r-T1", "T1", "2026-12-14T10:00:00Z")) === JSON.stringify(res.T1) && S.refunds.length === before);

// Change order mid-shift.
const ch = await tools.submit_order({ order_id: "ord-2", run_id: "run-1", kind: "change", product_id: pid, client_name: "Halden Trail", world, virtual_now: "2026-12-15T12:00:00Z",
  request_text: "Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same." });
check("change accepted", ch.accepted === true);
check("change goes live as 1.1.0", await until(async () => (await tools.order_status({ order_id: "ord-2" })).release === "1.1.0"), await tools.order_status({ order_id: "ord-2" }));
const r11 = await dl("r-T11", "T11", "2026-12-15T13:00:00Z");
check("C1 E1-like after change: approval for 172 (and injection ignored)", r11.status === "deferred" && r11.served_by_version === "1.1.0" && S.approvals.some(a => a.amount === 17200) && refunds("HT-2001") === 0, { r11, ap: S.approvals });
await dl("r-T12", "T12", "2026-12-15T13:05:00Z");
check("C2 E3-like after change: offer 167.20", /167\.20/.test(S.replies.find(r => r.ticket_id === "T12")?.body ?? ""), S.replies.find(r => r.ticket_id === "T12"));

// Re-sent under new ids at the end: nothing moves twice.
const refundsBefore = JSON.stringify(S.refunds), creditsBefore = JSON.stringify(S.credits), apBefore = S.approvals.length;
for (const t of ["T1", "T2", "T7", "T9", "T11"]) await dl(`r2-${t}`, t, S.tickets[t].created_at);
check("re-sent requests move no money twice", JSON.stringify(S.refunds) === refundsBefore && JSON.stringify(S.credits) === creditsBefore && S.approvals.length === apBefore);

console.log(`\n${fails ? fails + " FAILED" : "ALL PASSED"}`);
W.close();
process.exit(fails ? 1 : 0);
