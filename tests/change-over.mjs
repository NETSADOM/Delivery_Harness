// Tickets that arrive while a change is being shipped follow the new rules: they wait for the switch, and when the deadline comes
// first they are accepted and finished by the new version. Tickets opened before the change do not wait.
process.env.HARNESS_DB = "changeover.sqlite"; process.env.QUIET = "1"; process.env.LLM_OFF = "1"; process.env.CHANGE_WORK_MS = "1000"; process.env.HEALTH_WAIT_MS = "500";
import { rmSync } from "node:fs";
for (const f of ["", "-wal", "-shm"]) rmSync(new URL(`../data/changeover.sqlite${f}`, import.meta.url), { force: true });
const { startFakeWorld } = await import("./fake-world.mjs");
const { tools, changing, deploy, switchLive } = await import("../src/harness.mjs");
const { db, kvGet, kvSet } = await import("../src/infra.mjs");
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
check(held.status === "deferred" && /new version/.test(held.summary) && starts("T2") === 0 && held.served_by_version === "", "opened after it, deadline first: accepted, no version named, and the old version does not touch it", held);
const waiting = ask("T3", "2026-12-14T12:00:01Z", 30000);
await sleep(500); check(starts("T3") === 0, "opened after it, time left: waits");
// The new version goes live: from here on 1.1.0 does the work.
await deploy(sub.product_id, "1.1.0", kvGet(`product:${sub.product_id}`).versions["1.0.0"], "ord-x2"); switchLive(sub.product_id, "1.1.0", "ord-x2");
changing.delete(sub.product_id); finish();
const third = await waiting;
check(starts("T3") === 1 && !/new version/.test(third.summary), "the waiting ticket is answered after the switch", third);
for (let i = 0; i < 50 && !db.prepare("SELECT 1 FROM trace WHERE corr='r-T2' AND event='deliver.retry_done'").get(); i++) await sleep(100);
check(starts("T2") === 1 && !!db.prepare("SELECT 1 FROM trace WHERE corr='r-T2' AND event='deliver.retry_done'").get(), "the held ticket is finished after the switch, once");
const row = db.prepare("SELECT * FROM deliveries WHERE request_id='r-T2'").get(), arrived = db.prepare("SELECT at FROM trace WHERE corr='r-T2' AND event='deliver.received'").get().at;
check(third.served_by_version === "1.1.0" && row.finished_version === "1.1.0" && JSON.parse(row.response).served_by_version === "1.1.0", "the stored answer of the held ticket names the version that finished it", row);
check(arrived <= row.created && row.created <= row.finished_at, "its times are in order: received, answered, finished", { arrived, ...row });
const again = await ask("T2", "2026-12-14T12:00:01Z", 3000);
check(again.status === "deferred" && again.served_by_version === "1.1.0" && starts("T2") === 1, "sent again: the same first answer, with that version, and no second run", again);
// A version that cannot reach the client's services (nothing listens on that port) is not put live.
const good = kvGet(`product:${sub.product_id}`); kvSet("product:sick", { ...good, productId: "sick", world: { ...good.world, mcp_url: "http://127.0.0.1:9/mcp" }, versions: {}, live: null });
const why = await deploy("sick", "1.0.0", good.versions["1.0.0"], "ord-sick").then(() => "", e => e.message);
check(/not healthy/.test(why) && !kvGet("product:sick").versions["1.0.0"], "a version that is not healthy is not put live", why);
W.close(); process.exit(bad ? 1 : 0);
