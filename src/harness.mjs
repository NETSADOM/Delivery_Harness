// The front door (Factory contract v1) and the orchestrator behind it.
// Orders run in the background; deliveries go to the product's live version; versions switch blue-green.
import { spawnSync, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isTransient, sleep, DATA, db, now, trace, kvGet, kvSet, Mcp, HARNESS, ledger, env } from "./infra.mjs";
import { createDesk, preflight } from "./app/desk.mjs";
import { mapArgs } from "./app/world.mjs";
import { discover, parseChange } from "./discovery.mjs";
import { decide, POLICY_V1 } from "./app/policy.mjs";
import { createGenericApp } from "./gen/app.mjs";
import { toolsDigest } from "./gen/mold.mjs";
import { runGenericProduct, shipGenericChange } from "./gen/pipeline.mjs";

/** A version's desk: the Halden refund desk, or the generic app built from a mold/v1. */
function makeDesk(version, productId, mold, worldMcp) {
  return mold?.format === "mold/v1" ? createGenericApp({ version, productId, mold, build: mold.build, worldMcp }) : createDesk({ version, productId, mold, worldMcp });
}
const releaseEndpoints = productId => env.PUBLIC_URL ? { webhook_url: `${env.PUBLIC_URL.replace(/\/$/, "")}/webhooks/${encodeURIComponent(productId)}`, endpoints: { health: `${env.PUBLIC_URL.replace(/\/$/, "")}/health` } } : {};

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const commitSha = (() => { try { return execSync("git rev-parse HEAD", { cwd: fileURLToPath(new URL("../", import.meta.url)), stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } })();
const runtimes = new Map();   // productId -> { live, desks: Map(version -> desk), inflight: Map(version -> n) }
const pending = new Map();    // in-flight deliveries by product:request_id, so a retry joins the first attempt
export const changing = new Map();   // productId -> { virtualNow, done: Promise } while a change order is being shipped

// ---------- order store ----------
const getOrder = id => db.prepare("SELECT * FROM orders WHERE order_id=?").get(id);
function setOrder(id, fields) {
  const cur = getOrder(id) ?? {};
  const row = { ...cur, ...fields, order_id: id, updated: now() };
  db.prepare(`INSERT INTO orders(order_id,run_id,kind,product_id,state,stage,note,release,body,response,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(order_id) DO UPDATE SET run_id=excluded.run_id,kind=excluded.kind,product_id=excluded.product_id,state=excluded.state,stage=excluded.stage,note=excluded.note,release=excluded.release,body=excluded.body,response=excluded.response,updated=excluded.updated`)
    .run(row.order_id, row.run_id ?? null, row.kind ?? null, row.product_id ?? null, row.state ?? null, row.stage ?? null, row.note ?? null, row.release ?? null, row.body ?? null, row.response ?? null, row.updated);
  trace(id, "order.state", { state: row.state, stage: row.stage, note: row.note });
}

// ---------- products and versions ----------
function product(productId) { return kvGet(`product:${productId}`); }
function saveProduct(p) { kvSet(`product:${p.productId}`, p); }

function runtime(productId) {
  let rt = runtimes.get(productId);
  if (rt) return rt;
  const p = product(productId);
  if (!p) return null;
  rt = { live: p.live, desks: new Map(), inflight: new Map() };
  const appMcp = new Mcp(p.world.mcp_url, p.world.app_token, "world-app");
  for (const [v, mold] of Object.entries(p.versions)) rt.desks.set(v, makeDesk(v, productId, mold, appMcp));
  runtimes.set(productId, rt);
  return rt;
}

/** Gate: the policy tests (written from the client's rules, kept outside the app code) plus mold-specific checks. */
function gate(mold, corr) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=dot", "tests/policy.test.mjs"], { cwd: ROOT, encoding: "utf8", timeout: 60000 });
  const failures = [];
  if (r.status !== 0) failures.push(`policy tests failed: ${(r.stdout + r.stderr).slice(-800)}`);
  const P = mold.policies.at(-1);
  const probe = (paid, day) => decide({ now: new Date(Date.parse("2026-06-01") + day * 864e5).toISOString(), returnsLast90: 0,
    order: { id: "G", deliveredAt: "2026-06-01", shippingCents: 0, gift: false, openDispute: false, lines: [{ id: "L", paidCents: paid, finalSale: false, refundedCents: 0, kitParts: [] }] },
    ex: { reason: "changed_mind", condition: "unused", wants: "refund", items: [] } }, P);
  const atLimit = probe(P.approvalLimitCents + P.labelFeeCents, 1), above = probe(P.approvalLimitCents + P.labelFeeCents + 1, 1);
  if (atLimit.needsApproval || !above.needsApproval) failures.push(`approval boundary wrong at ${P.approvalLimitCents}`);
  if (probe(5000, P.fullWindowDays).outcome !== "refund" || probe(5000, P.fullWindowDays + 1).outcome === "refund") failures.push("full-window boundary wrong");
  if (probe(5000, 1).amountCents !== 5000 - P.labelFeeCents) failures.push("label fee wrong");
  const ok = failures.length === 0;
  ledger({ stage: "evaluate", order_id: corr, ms: Date.now() - t0, outcome: ok ? "pass" : "fail", ref: failures.join(" | ") });
  trace(corr, "gate", { ok, failures });
  return { ok, failures };
}

/** A version that is not healthy never goes live. The client's services may open a little late, so health is asked again for a while first. */
export async function deploy(productId, version, mold, corr) {
  const world = product(productId).world, desk = makeDesk(version, productId, mold, new Mcp(world.mcp_url, world.app_token, "world-app"));
  for (const until = Date.now() + HEALTH_WAIT_MS; ;) {
    const h = await desk.health().catch(e => ({ ok: false, error: e.message }));
    trace(corr, "deploy.health", { version, h });
    if (h?.ok) break;
    if (Date.now() >= until) throw new Error(`version ${version} is not healthy and was not put live: ${h?.error ?? "no answer"}`);
    await sleep(Math.min(15000, Math.max(100, until - Date.now())));
  }
  const p = product(productId);
  p.versions[version] = mold;
  saveProduct(p);
  const rt = runtime(productId);
  rt.desks.set(version, desk);
  return desk;
}

export function switchLive(productId, version, corr) {
  const rt = runtime(productId), p = product(productId);
  const from = rt.live;
  rt.live = version; p.live = version; p.history = [...(p.history ?? []), { version, at: now(), from }];
  saveProduct(p);
  trace(corr, "switch", { productId, from, to: version, inflightOnOld: rt.inflight.get(from) ?? 0 });
}

// ---------- orders ----------
/**
 * One dropped connection must not lose a client's order: the run stays open for hours. Connection trouble is tried again until the
 * world's tokens expire; any other error twice more, then the order is failed. Work already done (the answers, the switch) is kept.
 */
async function keepTrying(o, work) {
  const corr = o.order_id, until = Math.min(Date.parse(o.world?.expires_at ?? "") || Infinity, Date.now() + 3 * 36e5);
  let other = 0;
  for (let n = 1; ; n++) {
    try { return await work(); }
    catch (e) {
      if (o.run_id && getOrder(corr)?.run_id && getOrder(corr).run_id !== o.run_id) { trace(corr, "order.superseded", { run: o.run_id }); return; } // a newer run has begun
      const again = e.code === "ERR_INVALID_URL" || e.cause?.code === "ERR_INVALID_URL" || Date.now() > until ? false : isTransient(e) || ++other <= 2;
      trace(corr, again ? "order.retry" : "order.failed", { attempt: n, error: e.message, stack: e.stack?.split("\n").slice(0, 4) });
      if (!again) { setOrder(corr, { state: "failed", note: e.message.slice(0, 300) }); return; }
      await sleep(Math.min(30000, 2000 * n));
    }
  }
}

async function runNewProduct(o) { return keepTrying(o, () => buildNewProduct(o)); }
async function buildNewProduct(o) {
  const corr = o.order_id, productId = o.order_id, world = o.world;
  const factory = new Mcp(world.mcp_url, world.factory_token, "world-factory");
  {
    setOrder(corr, { state: "discovering", stage: "analyse" });
    const tools = await factory.listTools();
    trace(corr, "world.tools", { factory: Object.keys(tools), digest: toolsDigest(tools).slice(0, 8000) });
    if (!product(productId)) saveProduct({ productId, runId: o.run_id, world, versions: {}, live: null, history: [] });
    const view = await factory.call("view", {});
    const scenarioId = view?.data?.scenario?.id ?? view?.scenario?.id ?? "";
    trace(corr, "scenario", { id: scenarioId, client: o.client_name });
    if (env.GENERIC === "1" || (scenarioId && scenarioId !== "halden-trail" && env.GENERIC !== "0")) {
      const practice = new Mcp(world.mcp_url, world.factory_token, "world-practice");
      await runGenericProduct(o, { factory, view, tools: await practice.listTools(), setOrder, deploy, switchLive, releaseEndpoints, product });
      return;
    }
    const t0 = Date.now();
    const { mold, transcript } = await discover({ factory, orderId: corr, requestText: o.request_text, corr, view });
    kvSet(`transcript:${corr}`, transcript);
    ledger({ stage: "analyse", product_id: productId, order_id: corr, ms: Date.now() - t0, outcome: `${transcript.length} answers`, ref: "discovery" });

    setOrder(corr, { state: "building", stage: "plan" });
    // Practice copy: check the services the app needs exist and are reachable.
    const appMcp = new Mcp(world.mcp_url, world.factory_token, "world-practice");
    const practice = await appMcp.listTools();
    const need = ["helpdesk_get_ticket", "helpdesk_reply", "helpdesk_set_status", "payments_get_order", "payments_refund", "teamchat_request_approval"];
    const missing = need.filter(n => !practice[n]);
    const pf = await preflight(practice, mapArgs);
    trace(corr, "preflight", { ok: pf.length === 0, problems: pf });
    trace(corr, "practice.tools", { tools: Object.keys(practice), missing, schemas: Object.fromEntries(Object.entries(practice).map(([k, v]) => [k, v.inputSchema])) });

    setOrder(corr, { state: "testing", stage: "evaluate" });
    const g = gate(mold, corr);
    if (!g.ok) throw new Error(`gate failed: ${g.failures.join("; ")}`);

    setOrder(corr, { state: "deploying", stage: "deploy" });
    const version = "1.0.0";
    await deploy(productId, version, mold, corr);
    switchLive(productId, version, corr);

    const release = { version, product_id: productId, ...(commitSha ? { commit_sha: commitSha } : {}), ...(env.PUBLIC_URL ? { webhook_url: `${env.PUBLIC_URL.replace(/\/$/, "")}/webhooks/${encodeURIComponent(productId)}`, endpoints: { health: `${env.PUBLIC_URL.replace(/\/$/, "")}/health` } } : {}), notes: `Refund desk ${version}: policy ${mold.policies.at(-1).id}. Rules in code, one model call per ticket for reading. Gate: ${g.ok ? "pass" : "fail"}. Defaults: ${mold.decisions.filter(d => d.source === "default").map(d => d.key).join(", ")}.`.slice(0, 1900) };
    const r = await factory.call("mark_build_complete", { order_id: corr, release }, { timeoutMs: 30000, retries: 8 });
    trace(corr, "mark_build_complete", { r });
    setOrder(corr, { state: "live", stage: "live", release: version, product_id: productId });
  }
}

async function runChange(o) {
  const productId = o.product_id ?? kvGet(`run-product:${o.run_id}`);
  let finished; const done = new Promise(r => (finished = r));
  changing.set(productId, { virtualNow: o.virtual_now ?? null, done });
  try { await shipChange(o, productId); } finally { changing.delete(productId); finished(); }
}

async function shipChange(o, productId) {
  const corr = o.order_id;
  const p = product(productId);
  if (!p?.live) { setOrder(corr, { state: "failed", note: `no live product ${productId ?? "(none)"} to change` }); return; }
  if (p.versions[p.live]?.format === "mold/v1") {
    await keepTrying(o, () => shipGenericChange(o, productId, { setOrder, deploy, switchLive, product, appTools: p => new Mcp(o.world?.mcp_url ?? p.world.mcp_url, o.world?.app_token ?? p.world.app_token, "world-app").listTools(), factory: (o, p) => new Mcp(o.world?.mcp_url ?? p.world.mcp_url, o.world?.factory_token ?? p.world.factory_token, "world-factory") }));
    return;
  }
  const factory = new Mcp(o.world?.mcp_url ?? p.world.mcp_url, o.world?.factory_token ?? p.world.factory_token, "world-factory");
  try {
    setOrder(corr, { state: "building", stage: "plan", product_id: productId });
    const cur = p.versions[p.live];
    const latest = cur.policies.at(-1);
    const { patch, unclear } = await parseChange({ text: o.request_text, current: latest, corr, orderId: corr });
    const n = cur.policies.length + 1;
    const next = { ...latest, ...patch, id: `returns-v${n}`, effectiveFrom: o.virtual_now ?? now() };
    const mold = { ...cur, version: cur.version + 1, policies: [...cur.policies, next], changes: [...(cur.changes ?? []), { order: corr, text: o.request_text, patch, unclear, effectiveFrom: next.effectiveFrom }] };

    setOrder(corr, { state: "testing", stage: "evaluate" });
    const g = gate(mold, corr);
    if (!g.ok) throw new Error(`gate failed: ${g.failures.join("; ")}`);

    setOrder(corr, { state: "deploying", stage: "deploy" });
    const [ma, mi] = p.live.split(".").map(Number);
    const version = `${ma}.${mi + 1}.0`;
    await deploy(productId, version, mold, corr);   // green starts beside blue
    switchLive(productId, version, corr);           // new deliveries go to green; in-flight ones finish on blue
    const r = await factory.call("report_change_live", { order_id: corr, version, ...(commitSha ? { commit_sha: commitSha } : {}) }, { timeoutMs: 30000, retries: 8 });
    trace(corr, "report_change_live", { r });
    setOrder(corr, { state: "live", stage: "live", release: version });
  } catch (e) {
    trace(corr, "order.failed", { error: e.message, stack: e.stack?.split("\n").slice(0, 4) });
    setOrder(corr, { state: "failed", note: e.message.slice(0, 300) });
  }
}

/**
 * A new run of the same scenario uses the same order and ticket ids. Kept records would make it look finished already, and its
 * payments look made. The earlier run is saved whole to its own file, and this one starts with empty tables.
 */
function archiveRun(prior) {
  const name = `archive-${String(prior.run_id).replace(/[^a-z0-9-]/gi, "")}-${Date.now()}.sqlite`;
  db.exec(`VACUUM INTO '${fileURLToPath(new URL(name, DATA)).replace(/'/g, "''")}'`); // if this fails, nothing is deleted
  for (const t of ["orders", "deliveries", "webhooks", "effects", "approvals", "tickets", "ledger", "trace", "kv"]) db.exec(`DELETE FROM ${t}`);
  runtimes.clear(); pending.clear(); changing.clear();
  trace("harness", "run.archived", { run: prior.run_id, file: name });
}

// ---------- contract tools ----------
export const tools = {
  async describe() {
    return { contract_version: "1", name: HARNESS.name, version: HARNESS.version,
      harnesses: ["halden-factory orchestrator", "rules engine + extractor"], models: [env.LLM_MODEL ?? "gemini-3.1-flash-lite"] };
  },

  async submit_order(a) {
    let prior = getOrder(a.order_id);
    if (prior && a.kind !== "change" && a.run_id && prior.run_id && prior.run_id !== a.run_id) { archiveRun(prior); prior = null; }
    if (prior?.response) return JSON.parse(prior.response);
    const productId = a.kind === "change" ? (a.product_id ?? kvGet(`run-product:${a.run_id}`)) : a.order_id;
    const response = { accepted: true, product_id: productId, message: a.kind === "change" ? "Change order accepted; building, gating and switching." : "Order accepted; starting discovery." };
    setOrder(a.order_id, { run_id: a.run_id, kind: a.kind, product_id: productId, state: "queued", stage: "queued", body: JSON.stringify(a), response: JSON.stringify(response) });
    if (a.kind !== "change") kvSet(`run-product:${a.run_id}`, productId);
    setImmediate(() => (a.kind === "change" ? runChange({ ...a, product_id: productId }) : runNewProduct(a)));
    return response;
  },

  async order_status({ order_id }) {
    const o = getOrder(order_id);
    if (!o) return { state: "failed", note: "unknown order" };
    return { state: o.state, ...(o.stage ? { stage: o.stage } : {}), ...(o.note ? { note: o.note } : {}), ...(o.release ? { release: o.release } : {}) };
  },

  async deliver(a, { deadlineMs } = {}) {
    const key = `${a.product_id}:${a.request_id}`;
    const prior = db.prepare("SELECT response FROM deliveries WHERE product_id=? AND request_id=?").get(a.product_id, a.request_id);
    if (prior) { trace(a.request_id, "deliver.repeat", {}); return JSON.parse(prior.response); }
    if (pending.has(key)) return pending.get(key);
    trace(a.request_id, "deliver.received", { kind: a.kind }); // the time the answer is measured from, also when the work starts later
    const job = (async () => {
      // A ticket opened after a change order that is still shipping waits for the new version (it must follow the new policy).
      const ch = changing.get(a.product_id);
      if (ch && (!ch.virtualNow || !a.virtual_now || Date.parse(a.virtual_now) >= Date.parse(ch.virtualNow))) {
        trace(a.request_id, "deliver.wait_for_change", { change_virtual_now: ch.virtualNow });
        // Waiting stops while there is still time to do the work before the deadline. If the new version is not live by then, the
        // ticket is accepted now and finished by the new version: the old one would answer it under rules that no longer hold.
        const left = Math.max(1000, (deadlineMs ?? Date.now() + 60000) - Date.now() - WORK_MS);
        const shipped = await Promise.race([ch.done.then(() => true), new Promise(r => setTimeout(r, left, false))]);
        if (!shipped) {
          trace(a.request_id, "deliver.held_for_change", {});
          Promise.race([ch.done, new Promise(r => setTimeout(r, HOLD_MS))]).then(() => {
            const rt = runtime(a.product_id), desk = rt?.desks.get(rt.live);
            if (!desk) return;
            trace(a.request_id, "deliver.start", { kind: a.kind, version: rt.live, virtual_now: a.virtual_now, payload: a.payload, product_id: a.product_id, held: true });
            retryLater(desk, a, 0);
          });
          return { request_id: a.request_id, status: "deferred", served_by_version: "" /* no version has worked on it yet; the one that finishes it is recorded then */, summary: "Accepted; finishing after a service error (the new version is being switched in; this ticket follows the new rules)." };
        }
      }
      const rt = runtime(a.product_id) ?? runtime(kvGet(`run-product:${a.run_id}`));
      if (!rt?.live) return { request_id: a.request_id, status: "rejected", summary: "No live version for this product." };
      const version = rt.live, desk = rt.desks.get(version); let late = false; // late: answered "still working" before the work was done
      rt.inflight.set(version, (rt.inflight.get(version) ?? 0) + 1);
      trace(a.request_id, "deliver.start", { kind: a.kind, version, virtual_now: a.virtual_now, payload: a.payload, product_id: a.product_id });
      const work = desk.deliver(a, { corr: a.request_id }).then(r => { if (late) { recordFinish(a, version, r); trace(a.request_id, "deliver.late_done", { version, status: r.status }); } return r; }).then(r => ({ request_id: a.request_id, status: r.status, served_by_version: version, summary: (r.summary ?? "").slice(0, 2000) }))
        .catch(e => { trace(a.request_id, "deliver.error", { error: e.message, stack: e.stack?.split("\n").slice(0, 4) });
          if (!e.ended) retryLater(desk, a, 1);
          return { request_id: a.request_id, status: "deferred", served_by_version: version, summary: `Accepted; finishing after a service error (${e.message.slice(0, 200)}).` }; })
        .finally(() => rt.inflight.set(version, rt.inflight.get(version) - 1));
      const budget = Math.max(5000, (deadlineMs ?? Date.now() + 110000) - Date.now() - 8000);
      const timeout = new Promise(res => setTimeout(() => { late = true; res({ request_id: a.request_id, status: "deferred", served_by_version: version, summary: "Accepted; still working (services slow), will finish in the background." }); }, budget));
      return Promise.race([work, timeout]);
    })();
    pending.set(key, job);
    try {
      const res = await job;
      db.prepare("INSERT OR IGNORE INTO deliveries(product_id,request_id,kind,response,version,created) VALUES(?,?,?,?,?,?)").run(a.product_id, a.request_id, a.kind, JSON.stringify(res), res.served_by_version ?? "", now());
      trace(a.request_id, "deliver.done", res);
      return res;
    } finally { pending.delete(key); }
  }
};

const WORK_MS = Number(env.CHANGE_WORK_MS ?? 30000);  // left of the deadline for the work itself after waiting for a change
const HOLD_MS = 12 * 60000;                           // a change that takes longer than this is not waited for
const HEALTH_WAIT_MS = Number(env.HEALTH_WAIT_MS ?? 5 * 60000); // how long a new version may take to become healthy

/**
 * A delivery answered early was finished later. The stored answer keeps its first status and text, and names the version that really did
 * the work: that can be another one than was live when the delivery was accepted.
 */
function recordFinish(a, version, r) {
  const row = db.prepare("SELECT response FROM deliveries WHERE product_id=? AND request_id=?").get(a.product_id, a.request_id);
  if (!row) return;
  db.prepare("UPDATE deliveries SET response=?, version=?, finished_version=?, finished_at=?, finished_status=? WHERE product_id=? AND request_id=?")
    .run(JSON.stringify({ ...JSON.parse(row.response), served_by_version: version }), version, version, now(), r?.status ?? "", a.product_id, a.request_id);
}

// Retries take turns, three at a time: when models or services are short, hundreds of cases retried together use up what the new ones need.
const RETRIES = 3, queue = []; let retrying = 0;
export async function inTurn(work) {
  if (retrying >= RETRIES) await new Promise(go => queue.push(go)); else retrying++;
  try { return await work(); } finally { const next = queue.shift(); if (next) next(); else retrying--; }
}

/** A delivery that failed part-way is finished in the background. Every side effect is keyed, so a retry is safe. */
function retryLater(desk, a, attempt) {
  if (attempt > 12) { trace(a.request_id, "deliver.gave_up", {}); // never left lying: a person gets it
    desk.giveUp?.(a, { corr: a.request_id }).catch(e => trace(a.request_id, "deliver.give_up_error", { error: e.message })); return; }
  setTimeout(() => inTurn(() => desk.deliver(a, { corr: a.request_id }))
    .then(r => { recordFinish(a, desk.version, r); trace(a.request_id, "deliver.retry_done", { attempt, version: desk.version, r }); })
    .catch(e => { trace(a.request_id, "deliver.retry_error", { attempt, error: e.message }); if (!e.ended) retryLater(desk, a, attempt + 1); }), Math.min(90000, 15000 * attempt)); // about 15 minutes in all: an outage can last that long
}

/** Webhooks to the app (approval.decided, refund.settled). Deduplicated on webhook-id, then on the event's own ids in the app. */
export async function webhook({ run_id, product_id, webhook_id, type, body }) {
  const corr = `wh:${webhook_id}`;
  const fresh = db.prepare("INSERT OR IGNORE INTO webhooks(webhook_id,type,received) VALUES(?,?,?)").run(webhook_id, type, now()).changes;
  if (!fresh) { trace(corr, "webhook.duplicate", { type }); return; }
  const evt = typeof body === "string" ? JSON.parse(body) : body ?? {};
  const t = evt.type ?? type, data = evt.data ?? evt;
  trace(corr, "webhook.in", { type: t, data });
  let productId = product_id ?? (run_id ? kvGet(`run-product:${run_id}`) : null);
  if (!productId) { // HTTPS webhooks carry no run id: with one live product, it is that one
    const live = db.prepare("SELECT k FROM kv WHERE k LIKE 'product:%'").all().map(r => r.k.slice(8)).filter(p => runtime(p)?.live);
    if (live.length === 1) productId = live[0];
  }
  const rt = runtime(productId);
  if (!rt?.live) { trace(corr, "webhook.no_product", { run_id }); return; }
  try { await rt.desks.get(rt.live).webhook(t, data, { corr }); }
  catch (e) {
    trace(corr, "webhook.error", { error: e.message });
    db.prepare("DELETE FROM webhooks WHERE webhook_id=?").run(webhook_id); // allow the sender's retry to try again
    throw e;
  }
}

/** After a restart: deliveries that failed part-way, or were cut off mid-flight, are run again (effects are keyed, so nothing repeats). */
export function resumeFailedDeliveries() {
  const rows = db.prepare("SELECT product_id, request_id FROM deliveries WHERE finished_at IS NULL AND (response LIKE '%service error%' OR response LIKE '%still working%')").all();
  // Started but never answered: the process stopped while working on them.
  const live = db.prepare("SELECT k FROM kv WHERE k LIKE 'product:%'").all().map(r => r.k.slice(8));
  for (const s of db.prepare("SELECT corr, data FROM trace WHERE event='deliver.start' AND corr NOT IN (SELECT request_id FROM deliveries)").all()) {
    const d = JSON.parse(s.data);
    const pid = d.product_id ?? (live.length === 1 ? live[0] : null);
    if (pid && !rows.some(r => r.request_id === s.corr)) rows.push({ product_id: pid, request_id: s.corr, cutOff: true });
  }
  for (const r of rows) {
    const done = db.prepare("SELECT 1 FROM tickets WHERE ticket_id=?").get(r.request_id);
    if (done) continue;
    const st = db.prepare("SELECT data FROM trace WHERE corr=? AND event='deliver.start' ORDER BY id LIMIT 1").get(r.request_id);
    if (!st) continue;
    const s = JSON.parse(st.data);
    const rt = runtime(r.product_id);
    if (!rt?.live) continue;
    const a = { product_id: r.product_id, request_id: r.request_id, kind: s.kind, virtual_now: s.virtual_now, payload: s.payload };
    trace(r.request_id, "deliver.resume", { kind: s.kind, cutOff: !!r.cutOff });
    setTimeout(() => { const desk = rt.desks.get(rt.live); return desk.deliver(a, { corr: r.request_id }).then(x => { recordFinish(a, desk.version, x); trace(r.request_id, "deliver.resume_done", { ...x, version: desk.version }); }).catch(e => { trace(r.request_id, "deliver.resume_error", { error: e.message }); retryLater(desk, a, 1); }); }, 500 + Math.random() * 5000);
  }
}

export function resumeOrders() {
  for (const o of db.prepare("SELECT * FROM orders WHERE state NOT IN ('live','failed')").all()) {
    trace(o.order_id, "order.resume", { state: o.state });
    const a = JSON.parse(o.body);
    setImmediate(() => (a.kind === "change" ? runChange({ ...a, product_id: o.product_id }) : runNewProduct(a)));
  }
}
