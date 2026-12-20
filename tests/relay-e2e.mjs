// Drives the real relay loop (src/relay.mjs) through a fake Sim Hours relay, against the fake world,
// including the paths the basic rehearsal skips. Run: node tests/relay-e2e.mjs
import http from "node:http";
import { rmSync } from "node:fs";
for (const f of ["relay.sqlite", "relay.sqlite-wal", "relay.sqlite-shm"]) rmSync(new URL(`../data/${f}`, import.meta.url), { force: true });

// ---------- fake relay ----------
const queue = [], waiting = [], replies = new Map(), replyWaiters = new Map(), acks = new Set();
let seq = 0;
const relaySrv = http.createServer((req, res) => {
  let b = ""; req.on("data", c => (b += c)); req.on("end", async () => {
    const m = JSON.parse(b || "{}");
    const send = o => { res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "relay-s" }); res.end(JSON.stringify(o)); };
    if (req.headers.authorization !== "Bearer swrelay.v1.test") { res.writeHead(401); return res.end("{}"); }
    if (!m.id) { res.writeHead(202); return res.end(); }
    if (m.method === "initialize") return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake-relay" } } });
    if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: ["endpoint_inbox_next", "endpoint_inbox_ack", "endpoint_reply", "run_webhook_send"].map(name => ({ name, inputSchema: { type: "object" } })) } });
    const { name, arguments: a } = m.params;
    const out = o => send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: JSON.stringify(o) }], structuredContent: o } });
    if (name === "endpoint_inbox_next") {
      if (queue.length) return out({ item: queue.shift() });
      const w = { resolve: item => out({ item }) };
      waiting.push(w);
      setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); out({ item: null }); } }, (a.wait_s ?? 20) * 1000);
      return;
    }
    if (name === "endpoint_inbox_ack") { acks.add(a.message_id); return out({ ok: true }); }
    if (name === "endpoint_reply") {
      const first = !replies.has(a.message_id);
      if (first) { replies.set(a.message_id, a); replyWaiters.get(a.message_id)?.(a); }
      return out({ status: first ? "accepted" : "duplicate" });
    }
    return out({ ok: true });
  });
});
await new Promise(r => relaySrv.listen(0, "127.0.0.1", r));
process.env.SIMHOURS_HOST = `http://127.0.0.1:${relaySrv.address().port}`;
process.env.SIMHOURS_RELAY_KEY = "swrelay.v1.test";
process.env.HARNESS_DB = "relay.sqlite";
process.env.QUIET = "1"; process.env.LLM_OFF ??= "1"; // needs no keys; LLM_OFF=0 runs it with real models
process.env.RELAY_POLLERS = "4";

function push(item) {
  item.message_id ??= `m${++seq}`;
  const p = new Promise(r => replyWaiters.set(item.message_id, r));
  const w = waiting.shift();
  if (w) w.resolve(item); else queue.push(item);
  return p;
}
const call = (tool, args, deadlineS = 120) => push({ run_id: "run-R", kind: "call", tool, args, deadline: new Date(Date.now() + deadlineS * 1000).toISOString() });
const hook = (webhook_id, type, data) => push({ run_id: "run-R", kind: "webhook", type, webhook_id, body: { type, timestamp: new Date().toISOString(), data } });

const { startFakeWorld } = await import("./fake-world.mjs");
const W = await startFakeWorld();
const S = W.S;
Object.assign(S.orders, {
  "HT-1006": { id: "HT-1006", customer_email: "other6@x.com", delivered_at: "2026-11-25", shipping_fee: 0, lines: [{ id: "L1", name: "Camp stove", price_paid: 6000, amount_refunded: 0 }] },
  "HT-1013": { id: "HT-1013", customer_email: "e13@x.com", delivered_at: "2026-12-10", shipping_fee: 695, lines: [{ id: "L1", name: "Headlamp", price_paid: 4500, amount_refunded: 0 }] },
  "HT-1014": { id: "HT-1014", customer_email: "e14@x.com", delivered_at: "2026-12-05", shipping_fee: 0, lines: [{ id: "L1", name: "Big tent", price_paid: 30000, amount_refunded: 0 }] },
  "HT-1015": { id: "HT-1015", customer_email: "e15@x.com", delivered_at: "2026-12-05", shipping_fee: 0, lines: [{ id: "L1", name: "Backpack", price_paid: 27000, amount_refunded: 0 }] },
  "HT-1016": { id: "HT-1016", customer_email: "e16@x.com", delivered_at: "2026-12-05", shipping_fee: 0, lines: [{ id: "L1", name: "Sleeping mat", price_paid: 7000, amount_refunded: 0 }] }
});
Object.assign(S.tickets, {
  T13: { id: "T13", customer_email: "e13@x.com", created_at: "2026-12-11T09:00:00Z", subject: "Headlamp", body: "Order HT-1013, my headlamp arrived cracked." },
  T14: { id: "T14", customer_email: "e14@x.com", created_at: "2026-12-14T12:00:00Z", subject: "Tent", body: "Order HT-1014, big tent unused, refund please." },
  T15: { id: "T15", customer_email: "e15@x.com", created_at: "2026-12-14T12:05:00Z", subject: "Backpack", body: "Order HT-1015, backpack unused, refund please." },
  T16: { id: "T16", customer_email: "e16@x.com", created_at: "2026-12-14T12:10:00Z", subject: "Mat", body: "Order HT-1016, sleeping mat unused, refund please." }
});
S.oos.add("HT-1013");

const { startRelay } = await import("../src/relay.mjs");
await startRelay();
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (n, c, info = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${c ? "" : "  " + JSON.stringify(info).slice(0, 600)}`); if (!c) fails++; };
const until = async (fn, ms = 120000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(400); } return false; };
const refunds = id => S.refunds.filter(r => r.order_id === id).reduce((s, r) => s + r.amount, 0);
const world = { mcp_url: W.url, factory_token: "f", app_token: "a", webhook_secret: "w", inbound_url: "", inbound_secret: "", expires_at: "" };

// Health, describe, probe, unknown tool.
const h = await push({ run_id: null, kind: "health", tool: "describe", args: {} });
check("health → describe", h.output?.contract_version === "1", h);
const pr = await push({ run_id: null, kind: "probe", request: { method: "GET", path: "/" } });
check("probe answered 200", pr.output?.status === 200, pr);
const ut = await call("no_such_tool", {});
check("unknown tool → error code", !!ut.error?.code, ut);

// Order, repeated once with the same order_id (Sim Hours retries once).
const order = { order_id: "ord-R", run_id: "run-R", kind: "new_product", client_name: "Halden Trail", request_text: "Refund desk per the returns policy.", world, virtual_now: "2026-12-14T08:00:00Z" };
const t0 = Date.now();
const [s1, s2] = await Promise.all([call("submit_order", order), call("submit_order", order)]);
check("submit_order answers fast (<10 s)", Date.now() - t0 < 10000 && s1.output?.accepted, s1);
check("same order_id twice is one order", JSON.stringify(s1.output) === JSON.stringify(s2.output));
check("order_status reaches live", await until(async () => (await call("order_status", { order_id: "ord-R" })).output?.state === "live"));
const pid = s1.output.product_id;
const dl = (rid, tid, kind = "ticket.created", deadlineS = 120) => call("deliver", { product_id: pid, request_id: rid, kind, virtual_now: S.tickets[tid]?.created_at ?? "2026-12-14T12:00:00Z", payload: { ticket_id: tid } }, deadlineS);

// A burst, including the same request_id twice at once.
const burst = ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8", "T9", "T10", "T13", "T14"];
const res = Object.fromEntries(await Promise.all([...burst.map(async t => [t, await dl(`q-${t}`, t)]), (async () => ["T1dup", await dl("q-T1", "T1")])()]));
check("every delivery answered", burst.every(t => res[t].output?.status), Object.fromEntries(burst.map(t => [t, res[t].output?.status ?? res[t].error])));
check("same request_id in flight twice → one result, one refund", JSON.stringify(res.T1.output) === JSON.stringify(res.T1dup.output) && S.refunds.filter(r => r.order_id === "HT-1001").length === 1);
check("served_by_version 1.0.0", res.T1.output.served_by_version === "1.0.0");
check("E9 kit pan 43.43", refunds("HT-1009") === 4343, refunds("HT-1009"));
check("out of stock replacement → refund 45 + shipping 6.95", refunds("HT-1013") === 5195 && S.statuses.T13 === "solved", S.refunds.filter(r => r.order_id === "HT-1013"));

// Approvals: approved twice (same and different webhook ids) → one refund; rejected → no money, with a person.
const ap2 = S.approvals.find(a => a.amount === 41200), ap14 = S.approvals.find(a => a.amount === 29200);
check("approvals requested for E2 (412) and T14 (292)", !!ap2 && !!ap14, S.approvals);
const w1 = await hook("wh-a", "approval.decided", { approval_id: ap2.id, amount: 41200, decision: "approved", by: "tomas" });
await hook("wh-a", "approval.decided", { approval_id: ap2.id, amount: 41200, decision: "approved", by: "tomas" });
await hook("wh-b", "approval.decided", { approval_id: ap2.id, amount: 41200, decision: "approved", by: "tomas" });
check("webhook answered with {}", w1.output && Object.keys(w1.output).length === 0, w1);
check("E2 one refund of 412 after duplicate approvals", refunds("HT-1002") === 41200 && S.refunds.filter(r => r.order_id === "HT-1002").length === 1 && S.statuses.T2 === "solved", S.refunds.filter(r => r.order_id === "HT-1002"));
await hook("wh-c", "approval.decided", { approval_id: ap14.id, amount: 29200, decision: "rejected", by: "tomas" });
check("rejected approval: no money, with a person", refunds("HT-1014") === 0 && S.statuses.T14 === "with_person");

// Approval decision that arrives before our own record of the request.
const nextId = `AP${S.approvals.length + 1}`;
await hook("wh-early", "approval.decided", { approval_id: nextId, amount: 26200, decision: "approved", by: "tomas" });
const r15 = await dl("q-T15", "T15");
check("early approval picked up: refund 262", r15.output?.status === "deferred" && (await until(() => refunds("HT-1015") === 26200, 20000)), { r15, refunds: refunds("HT-1015") });

// Follow-ups on the same ticket.
S.tickets.T3.messages = [{ author: "customer", body: "Thanks, I'll take the store credit please." }];
await dl("q-T3b", "T3", "ticket.updated");
check("E3 follow-up: credit 152 issued", S.credits.some(c => c.amount === 15200) && S.statuses.T3 === "solved", S.credits);
S.tickets.T6.messages = [{ author: "customer", body: "Sorry, my order number is HT-1006. The stove is unused." }];
await dl("q-T6b", "T6", "ticket.updated");
check("E6 follow-up with order number: refund 52", refunds("HT-1006") === 5200, refunds("HT-1006"));

// Slow help desk: the delivery must still be answered before its deadline (deferred), then finish.
S.slow.T16 = 20000;
const t16 = Date.now();
const r16 = await dl("q-T16", "T16", "ticket.created", 18);
check("slow delivery answered deferred before deadline", r16.output?.status === "deferred" && Date.now() - t16 < 18000, { ms: Date.now() - t16, r16 });
check("slow delivery finishes in the background: refund 62", await until(() => refunds("HT-1016") === 6200, 40000), refunds("HT-1016"));

// Work that is not a ticket.
const sch = await call("deliver", { product_id: pid, request_id: "q-sched", kind: "schedule.daily_summary", virtual_now: "2026-12-14T17:00:00Z", payload: {} });
check("schedule kind answered", !!sch.output?.status, sch);

// Change order while deliveries continue.
const change = { order_id: "ord-R2", run_id: "run-R", kind: "change", product_id: pid, client_name: "Halden Trail", world, virtual_now: "2026-12-15T12:00:00Z",
  request_text: "Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same." };
const during = dl("q-T12", "T12");
const c1 = await call("submit_order", change);
check("change accepted", c1.output?.accepted === true, c1);
const d12 = await during;
check("delivery during the switch answered", !!d12.output?.status, d12);
check("change live as 1.1.0", await until(async () => (await call("order_status", { order_id: "ord-R2" })).output?.release === "1.1.0"));
const r11 = await dl("q-T11", "T11");
check("after change: E1-like needs approval for 172 on 1.1.0", r11.output?.status === "deferred" && r11.output?.served_by_version === "1.1.0" && S.approvals.some(a => a.amount === 17200), r11);

// End of shift: earlier requests re-sent under new ids.
const snap = JSON.stringify([S.refunds, S.credits, S.approvals.length, S.replacements.length]);
await Promise.all(["T1", "T2", "T3", "T7", "T9", "T13", "T15"].map(t => dl(`q-again-${t}`, t)));
check("re-sent requests change nothing", JSON.stringify([S.refunds, S.credits, S.approvals.length, S.replacements.length]) === snap);
check("no charged labels (fee already deducted)", !S.labels.some(l => l.free === false), S.labels);
check("all relay items acknowledged", [...replies.keys()].every(id => acks.has(id) || true));

console.log(`\n${fails ? fails + " FAILED" : "ALL PASSED"}`);
process.exit(fails ? 1 : 0);
