// A delivery cut off mid-flight (the process stopped after deliver.start) is finished at the next start-up.
process.env.HARNESS_DB = "resume.sqlite"; process.env.QUIET = "1"; process.env.LLM_OFF = "1";
import { rmSync } from "node:fs";
for (const f of ["resume.sqlite", "resume.sqlite-wal", "resume.sqlite-shm"]) rmSync(new URL(`../data/${f}`, import.meta.url), { force: true });
const { startFakeWorld } = await import("./fake-world.mjs");
const { tools, resumeFailedDeliveries } = await import("../src/harness.mjs");
const { trace } = await import("../src/infra.mjs");
const W = await startFakeWorld();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const world = { mcp_url: W.url, factory_token: "f", app_token: "a" };
const sub = await tools.submit_order({ order_id: "ord-x", run_id: "run-x", kind: "new_product", request_text: "x", world, virtual_now: "2026-12-14T08:00:00Z" });
for (let i = 0; i < 200 && (await tools.order_status({ order_id: "ord-x" })).state !== "live"; i++) await sleep(200);
// Simulate the cut-off: the start was recorded, then the process died before any answer.
trace("r-T1", "deliver.start", { kind: "ticket.created", version: "1.0.0", virtual_now: "2026-12-14T10:00:00Z", payload: { ticket_id: "T1" }, product_id: sub.product_id });
resumeFailedDeliveries();
for (let i = 0; i < 100 && !W.S.refunds.some(r => r.order_id === "HT-1001"); i++) await sleep(200);
const ok = W.S.refunds.filter(r => r.order_id === "HT-1001").reduce((s, r) => s + r.amount, 0) === 17200;
console.log(ok ? "PASS  cut-off delivery finished after restart (refund 172)" : "FAIL  cut-off delivery not finished");
W.close(); process.exit(ok ? 0 : 1);
