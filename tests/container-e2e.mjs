// Rehearsal through the container image, the way the Sim Hours sandbox drives it: every call to the
// front door signed with Standard Webhooks headers, the world reached from inside the container, and
// approvals sent as signed webhooks to the release's webhook address.
// Run: docker run -d --name hf-e2e -p 18081:8080 -e SIMHOURS_SIGNING_SECRET=<s> -e LLM_OFF=1 halden-factory:dev
//      node tests/container-e2e.mjs <s> [front-door-url]
import { createHmac } from "node:crypto";
import { startFakeWorld } from "./fake-world.mjs";

const SECRET = process.argv[2], DOOR = process.argv[3] ?? "http://localhost:18081";
const WEBHOOK_SECRET = "whsec_" + Buffer.from("fake-world-webhook-secret-123").toString("base64");
const W = await startFakeWorld(18090, "0.0.0.0");
const S = W.S;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0, n = 0;
const check = (name, ok, info = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + JSON.stringify(info).slice(0, 400)}`); if (!ok) fails++; };
const sign = (secret, id, raw) => { const ts = Math.floor(Date.now() / 1000); return { "webhook-id": id, "webhook-timestamp": String(ts),
  "webhook-signature": "v1," + createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${ts}.${raw}`).digest("base64") }; };
async function call(name, args, id = `msg_${++n}_${Date.now()}`) {
  const raw = JSON.stringify({ jsonrpc: "2.0", id: n, method: "tools/call", params: { name, arguments: args } });
  const r = await fetch(`${DOOR}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...sign(SECRET, id, raw) }, body: raw });
  const j = await r.json(); return j.result?.structuredContent ?? j;
}
async function hook(pid, id, evt) {
  const raw = JSON.stringify(evt);
  const r = await fetch(`${DOOR}/webhooks/${pid}`, { method: "POST", headers: { "content-type": "application/json", ...sign(WEBHOOK_SECRET, id, raw) }, body: raw });
  return r.status;
}
const until = async (fn, ms = 180000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(1000); } return false; };

const world = { mcp_url: "http://host.docker.internal:18090/mcp", factory_token: "f", app_token: "a", webhook_secret: WEBHOOK_SECRET, inbound_url: "", inbound_secret: "", expires_at: "" };
const d = await call("describe", {});
check("describe answers through the container", d.contract_version === "1", d);
const sub = await call("submit_order", { order_id: "c-ord-1", run_id: "c-run-1", kind: "new_product", client_name: "Halden Trail", request_text: "Refund desk per returns policy.", world, virtual_now: "2026-12-14T08:00:00Z" }, "same-submit");
check("submit_order accepted", sub.accepted === true, sub);
const again = await call("submit_order", { order_id: "c-ord-1", run_id: "c-run-1", kind: "new_product", world }, "same-submit");
check("same signed call twice gives the first answer", JSON.stringify(again) === JSON.stringify(sub), again);
check("order goes live", await until(async () => (await call("order_status", { order_id: "c-ord-1" })).state === "live"), await call("order_status", { order_id: "c-ord-1" }));
const pid = sub.product_id;
const refunds = id => S.refunds.filter(r => r.order_id === id).reduce((s, r) => s + r.amount, 0);
const dl = (rid, t) => call("deliver", { product_id: pid, request_id: rid, kind: "ticket.created", virtual_now: S.tickets[t].created_at, payload: { ticket_id: t } });
const res = {};
await Promise.all(["T1", "T2", "T3", "T5", "T8", "T13"].map(async t => (res[t] = await dl(`r-${t}`, t))));
check("E1 refund 172 served by 1.0.0", refunds("HT-1001") === 17200 && res.T1.served_by_version === "1.0.0", res.T1);
check("E2 deferred for approval", res.T2.status === "deferred" && S.approvals.length === 1, res.T2);
check("E5 declined (final sale)", refunds("HT-1005") === 0 && /final sale/i.test(S.replies.find(r => r.ticket_id === "T5")?.body ?? ""));
check("E8 handed to a person", S.statuses.T8 === "with_person");
check("wrong size keeps the label fee (16.00)", refunds("HT-1013") === 1600, refunds("HT-1013"));
const ap = S.approvals[0];
const evt = { type: "approval.decided", timestamp: new Date().toISOString(), data: { approval_id: ap.id, amount: ap.amount, decision: "approved", by: "tomas", subject: "T2" } };
check("signed webhook accepted", (await hook(pid, "wh-1", evt)) === 200);
check("webhook with a bad signature refused", (await fetch(`${DOOR}/webhooks/${pid}`, { method: "POST", headers: { "content-type": "application/json", "webhook-id": "x", "webhook-timestamp": String(Math.floor(Date.now() / 1000)), "webhook-signature": "v1,AAAA" }, body: JSON.stringify(evt) })).status === 401);
await hook(pid, "wh-1", evt); await hook(pid, "wh-2", evt);
await until(async () => refunds("HT-1002") > 0, 20000);
check("E2 refunded once after approval (duplicates ignored)", refunds("HT-1002") === 41200 && S.refunds.filter(r => r.order_id === "HT-1002").length === 1, S.refunds.filter(r => r.order_id === "HT-1002"));
check("repeat request_id returns the first result", JSON.stringify(await dl("r-T1", "T1")) === JSON.stringify(res.T1));
const ch = await call("submit_order", { order_id: "c-ord-2", run_id: "c-run-1", kind: "change", product_id: pid, client_name: "Halden Trail", world, virtual_now: "2026-12-15T12:00:00Z",
  request_text: "Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same." });
check("change accepted", ch.accepted === true, ch);
check("change live as 1.1.0", await until(async () => (await call("order_status", { order_id: "c-ord-2" })).release === "1.1.0"), await call("order_status", { order_id: "c-ord-2" }));
const r11 = await dl("r-T11", "T11");
check("after the change: approval at 172 on 1.1.0", r11.status === "deferred" && r11.served_by_version === "1.1.0", r11);
console.log(`\n${fails ? fails + " FAILED" : "ALL PASSED"}`);
W.close(); process.exit(fails ? 1 : 0);
