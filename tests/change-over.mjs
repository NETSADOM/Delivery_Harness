// Tickets that arrive while a change is being shipped follow the new rules: they wait for the switch, and when the deadline comes
// first they are accepted and finished by the new version. Tickets opened before the change do not wait.
process.env.HARNESS_DB = "changeover.sqlite"; process.env.QUIET = "1"; process.env.LLM_OFF = "1"; process.env.CHANGE_WORK_MS = "1000";
import { rmSync } from "node:fs";
for (const f of ["", "-wal", "-shm"]) rmSync(new URL(`../data/changeover.sqlite${f}`, import.meta.url), { force: true });
const { startFakeWorld } = await import("./fake-world.mjs");
const { tools, changing } = await import("../src/harness.mjs");
const { db } = await import("../src/infra.mjs");
const W = await startFakeWorld(), sleep = ms => new Promise(r => setTimeout(r, ms));
const world = { mcp_url: W.url, factory_token: "f", app_token: "a" };
const sub = await tools.submit_order({ order_id: "ord-x", run_id: "run-x", kind: "new_product", request_text: "x", world, virtual_now: "2026-12-14T08:00:00Z" });
for (let i = 0; i < 200 && (await tools.order_status({ order_id: "ord-x" })).state !== "live"; i++) await sleep(100);
let bad = 0; const check = (ok, what, seen = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`, ok ? "" : seen); if (!ok) bad++; };
let finish; changing.set(sub.product_id, { virtualNow: "2026-12-14T12:00:00Z", done: new Promise(r => (finish = r)) });
const ask = (id, at, ms) => tools.deliver({ product_id: sub.product_id, run_id: "run-x", request_id: `r-${id}`, kind: "ticket.created", virtual_now: at, payload: { ticket_id: id } }, { deadlineMs: Date.now() + ms });
const starts = id => db.prepare("SELECT COUNT(*) n FROM trace WHERE corr=? AND event='deliver.start'").get(`r-${id}`).n;
const before = await ask("T1", "2026-12-14T10:00:00Z", 30000);
check(before.served_by_version === "1.0.0" && !/new version/.test(before.summary), "opened before the change: answered at once by the old version", before);
const held = await ask("T2", "2026-12-14T12:00:01Z", 3000);
check(held.status === "deferred" && /new version/.test(held.summary) && starts("T2") === 0, "opened after it, deadline first: accepted, and the old version does not touch it", held);
const waiting = ask("T3", "2026-12-14T12:00:01Z", 30000);
await sleep(500); check(starts("T3") === 0, "opened after it, time left: waits");
changing.delete(sub.product_id); finish();
const third = await waiting;
check(starts("T3") === 1 && !/new version/.test(third.summary), "the waiting ticket is answered after the switch", third);
for (let i = 0; i < 50 && !db.prepare("SELECT 1 FROM trace WHERE corr='r-T2' AND event='deliver.retry_done'").get(); i++) await sleep(100);
check(starts("T2") === 1 && !!db.prepare("SELECT 1 FROM trace WHERE corr='r-T2' AND event='deliver.retry_done'").get(), "the held ticket is finished after the switch, once");
W.close(); process.exit(bad ? 1 : 0);
