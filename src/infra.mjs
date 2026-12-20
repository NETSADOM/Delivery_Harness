// Shared infrastructure: env, SQLite store, trace log, MCP client, LLM client. No dependencies.
import { readFileSync, mkdirSync, appendFileSync, existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = new URL("../", import.meta.url);
export const env = { ...process.env };
if (existsSync(new URL(".env", ROOT))) {
  for (const l of readFileSync(new URL(".env", ROOT), "utf8").split(/\r?\n/)) {
    const i = l.indexOf("=");
    if (i > 0 && !l.startsWith("#")) env[l.slice(0, i).trim()] ??= l.slice(i + 1).trim();
  }
}

export const HARNESS = { name: "halden-factory", version: "0.2.0" };
export const sha = s => createHash("sha256").update(String(s)).digest("hex").slice(0, 16);
export const uuid = randomUUID;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- store ----------
// Working files live in data/ beside the code, or under SIMHOURS_WORKDIR in the Sim Hours sandbox.
export const DATA = env.SIMHOURS_WORKDIR ? new URL(`file:///${env.SIMHOURS_WORKDIR.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/?$/, "/")}data/`) : new URL("data/", ROOT);
mkdirSync(DATA, { recursive: true });
export const db = new DatabaseSync(fileURLToPath(new URL(env.HARNESS_DB ?? "harness.sqlite", DATA)));
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS orders (order_id TEXT PRIMARY KEY, run_id TEXT, kind TEXT, product_id TEXT, state TEXT, stage TEXT, note TEXT, release TEXT, body TEXT, response TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS deliveries (product_id TEXT, request_id TEXT, kind TEXT, response TEXT, version TEXT, created TEXT, PRIMARY KEY (product_id, request_id));
CREATE TABLE IF NOT EXISTS webhooks (webhook_id TEXT PRIMARY KEY, type TEXT, received TEXT);
CREATE TABLE IF NOT EXISTS effects (key TEXT PRIMARY KEY, tool TEXT, result TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS approvals (approval_id TEXT, business_key TEXT PRIMARY KEY, ticket_id TEXT, product_id TEXT, plan TEXT, state TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS tickets (ticket_key TEXT PRIMARY KEY, ticket_id TEXT, outcome TEXT, result TEXT, created TEXT);
CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id TEXT, order_id TEXT, stage TEXT, harness TEXT, model TEXT, tokens_in INT, tokens_out INT, cost_usd REAL, ms INT, outcome TEXT, ref TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS trace (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, corr TEXT, event TEXT, data TEXT);
`);
export const now = () => new Date().toISOString();
export const kvGet = k => { const r = db.prepare("SELECT v FROM kv WHERE k=?").get(k); return r ? JSON.parse(r.v) : undefined; };
export const kvSet = (k, v) => db.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(k, JSON.stringify(v));

// ---------- trace ----------
const LOG = new URL("trace.jsonl", DATA);
export function trace(corr, event, data = {}) {
  const rec = { at: now(), corr, event, ...data };
  let s; try { s = JSON.stringify(data); } catch { s = "{}"; }
  db.prepare("INSERT INTO trace(at,corr,event,data) VALUES(?,?,?,?)").run(rec.at, corr ?? "", event, s);
  try { appendFileSync(LOG, JSON.stringify(rec) + "\n"); } catch {}
  if (env.QUIET !== "1") console.log(`${rec.at.slice(11, 23)} [${corr ?? "-"}] ${event}`, short(data));
}
const short = d => { const s = JSON.stringify(d); return s.length > 300 ? s.slice(0, 300) + "…" : s; };

// What became of a delivery that was answered before its work was done: which version finished it, when, and how it ended.
for (const c of ["finished_version TEXT", "finished_at TEXT", "finished_status TEXT"]) { try { db.exec(`ALTER TABLE deliveries ADD COLUMN ${c}`); } catch {} }
for (const c of ["commit_sha TEXT", "run_id TEXT"]) { try { db.exec(`ALTER TABLE ledger ADD COLUMN ${c}`); } catch {} }
/** One ledger row per stage run (and per model call). Returns its id, so a later commit can be attached. */
export function ledger(row) {
  return Number(db.prepare("INSERT INTO ledger(product_id,order_id,stage,harness,model,tokens_in,tokens_out,cost_usd,ms,outcome,ref,at,commit_sha,run_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(row.product_id ?? "", row.order_id ?? "", row.stage, row.harness ?? "halden-factory", row.model ?? "", row.tokens_in ?? 0, row.tokens_out ?? 0, row.cost_usd ?? 0, row.ms ?? 0, row.outcome ?? "", row.ref ?? "", now(), row.commit_sha ?? null, row.run_id ?? null).lastInsertRowid);
}
/** Ledger rows written since id "from" for one order get the commit they produced. */
export function ledgerCommit(orderId, fromId, commitSha) {
  db.prepare("UPDATE ledger SET commit_sha=? WHERE order_id=? AND id>? AND commit_sha IS NULL").run(commitSha, orderId, fromId);
}
export const ledgerMark = () => Number(db.prepare("SELECT COALESCE(MAX(id),0) m FROM ledger").get().m);

// ---------- MCP client (Streamable HTTP, JSON-RPC) ----------
/** A failure that says nothing about the request: a timeout, a dropped connection, a busy or restarting service. */
export const isTransient = e => !!(e?.retry || e?.name === "TimeoutError" || e?.cause?.code && e.cause.code !== "ERR_INVALID_URL" || e?.message === "fetch failed" || e?.status >= 500 || e?.status === 429);
export class Mcp {
  constructor(url, token, name = "mcp") { this.url = url; this.token = token; this.name = name; this.session = null; this.id = 0; this.tools = null; this.ready = null; }
  async #post(body, timeoutMs) {
    const r = await fetch(this.url, {
      method: "POST", signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${this.token}`,
        "MCP-Protocol-Version": "2025-06-18", ...(this.session ? { "Mcp-Session-Id": this.session } : {}) },
      body: JSON.stringify(body)
    });
    this.session = r.headers.get("mcp-session-id") ?? this.session;
    const t = await r.text();
    if (r.status === 404 && this.session) { this.session = null; this.ready = null; throw Object.assign(new Error("session expired"), { retry: true }); }
    if (!r.ok) throw Object.assign(new Error(`${this.name} HTTP ${r.status}: ${t.slice(0, 300)}`), { status: r.status, retry: r.status >= 500 || r.status === 429 });
    if (!t) return null;
    const datas = [...t.matchAll(/^data: (.*)$/gm)].map(m => m[1]);
    const msgs = (datas.length ? datas : [t]).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
    return msgs.find(m => m.id === body.id) ?? msgs.at(-1);
  }
  async init() {
    this.ready ??= (async () => {
      const r = await this.#post({ jsonrpc: "2.0", id: ++this.id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: HARNESS } }, 20000);
      await this.#post({ jsonrpc: "2.0", method: "notifications/initialized" }, 10000).catch(() => {});
      return r?.result;
    })().catch(e => { this.ready = null; throw e; });
    return this.ready;
  }
  async listTools({ retries = 4 } = {}) {
    for (let a = 0; ; a++) {
      try {
        await this.init();
        const r = await this.#post({ jsonrpc: "2.0", id: ++this.id, method: "tools/list", params: {} }, 20000);
        if (r?.error) throw Object.assign(new Error(`tools/list: ${r.error.message}`), { rpc: r.error });
        this.tools = Object.fromEntries((r?.result?.tools ?? []).map(t => [t.name, t]));
        return this.tools;
      } catch (e) { if (!isTransient(e) || a >= retries) throw e; await sleep(500 * 2 ** a); }
    }
  }
  /** Calls a tool. Returns parsed output; throws {toolError} when isError. Retries transport errors. */
  async call(name, args = {}, { timeoutMs = 30000, retries = 2 } = {}) {
    let last;
    for (let a = 0; a <= retries; a++) {
      try {
        await this.init();
        const r = await this.#post({ jsonrpc: "2.0", id: ++this.id, method: "tools/call", params: { name, arguments: args } }, timeoutMs);
        if (r?.error) throw Object.assign(new Error(`${name}: ${r.error.message}`), { rpc: r.error, retry: false });
        const res = r?.result ?? {};
        const text = (res.content ?? []).filter(c => c.type === "text").map(c => c.text).join("\n");
        let parsed = res.structuredContent;
        if (parsed === undefined) { try { parsed = JSON.parse(text); } catch { parsed = text; } }
        if (res.isError) throw Object.assign(new Error(`${name} error: ${text.slice(0, 400)}`), { toolError: parsed, retry: /\b(503|unavailable|timeout|temporar)/i.test(text) });
        return parsed;
      } catch (e) {
        last = e;
        if (!isTransient(e) || a === retries) throw e;
        await sleep(Math.min(15000, 500 * 2 ** a));
      }
    }
    throw last;
  }
}

// ---------- LLM: the sandbox's model service when given, else Gemini first and NVIDIA second ----------
// In the Sim Hours sandbox, models are reached only through SIMHOURS_MODEL_OPENAI_BASE_URL with
// SIMHOURS_MODEL_API_KEY. Model ids there are not known in advance: list them once and pick the
// cheapest family that is good enough (override with SIMHOURS_MODEL).
const PREFER = [/flash-lite/i, /haiku/i, /mini/i, /flash/i, /nano/i, /small/i, /sonnet/i, /./];
let sandboxModel = null, sandboxAlt = null, sandboxStrong = null;
// The "strong" route (mold, builder, referee, change parsing, the guarded agent) runs a few times per order, not per
// delivery, so it can afford a better model than the reader/planner.
const STRONG = [/sonnet/i, /^(?!.*lite).*flash/i, /gpt-5-mini|gpt-4\.1(?!-nano)(?!-mini)|gpt-4o(?!-mini)/i, /mini/i];
async function sandboxPick() {
  if (sandboxModel) return sandboxModel;
  if (env.SIMHOURS_MODEL) return (sandboxModel = env.SIMHOURS_MODEL);
  try {
    const r = await fetch(env.SIMHOURS_MODEL_OPENAI_BASE_URL.replace(/\/$/, "") + "/models", { headers: { Authorization: `Bearer ${env.SIMHOURS_MODEL_API_KEY}` }, signal: AbortSignal.timeout(10000) });
    const ids = ((await r.json()).data ?? []).map(m => m.id).filter(id => !/embed|whisper|tts|image|audio|moderation/i.test(id));
    for (const re of PREFER) { const hit = ids.find(id => re.test(id)); if (hit) { sandboxModel = hit; break; } }
    // The examiner runs on a different model (another family where possible).
    const fam = id => (id.match(/claude|gpt|gemini|llama|mistral|qwen|deepseek|nemotron|grok/i) ?? [id])[0].toLowerCase();
    sandboxAlt = env.SIMHOURS_MODEL_ALT ?? ids.find(id => id !== sandboxModel && fam(id) !== fam(sandboxModel ?? "") && PREFER.slice(0, 6).some(re => re.test(id)))
      ?? ids.find(id => id !== sandboxModel) ?? null;
    sandboxStrong = env.SIMHOURS_MODEL_STRONG ?? (() => { for (const re of STRONG) { const hit = ids.find(id => re.test(id) && !/preview|tts|live|image|realtime/i.test(id)); if (hit) return hit; } return null; })() ?? sandboxModel;
    trace("llm", "llm.sandbox_models", { ids: ids.slice(0, 40), picked: sandboxModel, alt: sandboxAlt, strong: sandboxStrong });
  } catch (e) { trace("llm", "llm.sandbox_models_error", { error: e.message }); }
  return (sandboxModel ??= env.LLM_MODEL ?? "gpt-4.1-mini");
}

// Budget and kill switch: model calls stop at 90% of SIMHOURS_BUDGET_USD (or HARNESS_BUDGET_USD); the
// app then reads tickets with its keyword reader, so traffic is still served. A KILL file stops them too.
export const BUDGET_USD = Number(env.SIMHOURS_BUDGET_USD ?? env.HARNESS_BUDGET_USD ?? 5);
export const spentUsd = () => db.prepare("SELECT COALESCE(SUM(cost_usd),0) s FROM ledger").get().s;
let killed = false;
export function modelsAllowed() {
  if (killed) return false;
  if (existsSync(new URL("KILL", DATA))) { killed = true; trace("llm", "llm.kill_switch", { why: "KILL file" }); return false; }
  if (spentUsd() >= BUDGET_USD * 0.9) { killed = true; trace("llm", "llm.kill_switch", { why: "budget", spent: spentUsd(), budget: BUDGET_USD }); return false; }
  return true;
}

const PROVIDERS = () => env.SIMHOURS_MODEL_OPENAI_BASE_URL ? [
  { name: "sandbox", url: env.SIMHOURS_MODEL_OPENAI_BASE_URL.replace(/\/$/, "") + "/chat/completions", key: env.SIMHOURS_MODEL_API_KEY, model: sandboxModel, price: [Number(env.PRICE_IN ?? 0.4e-6), Number(env.PRICE_OUT ?? 1.6e-6)], json: true }
] : [
  { name: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: env.GEMINI_API_KEY, model: env.LLM_MODEL ?? "gemini-3.1-flash-lite", price: [0.25e-6, 1.5e-6], json: true },
  { name: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", key: env.NVIDIA_API_KEY, model: env.LLM_FALLBACK_MODEL ?? "nvidia/nemotron-3.5-lightning-30b-a3b", price: [0.05e-6, 0.16e-6], json: false, extra: { chat_template_kwargs: { enable_thinking: false } } }
].filter(p => p.key);
// OpenRouter, when a key is given, is asked first; the free providers stay behind it, so an empty balance slows an order down but does not stop it.
// Three models: the builder, the examiner and the reader are never the same one, and neither are the three readings of a backup decision.
const ROUTER = {
  main: [env.OPENROUTER_MODEL ?? "anthropic/claude-haiku-5.5", [0.1e-6, 0.5e-6]],
  strong: [env.OPENROUTER_MODEL_STRONG ?? "anthropic/claude-sonnet-5.5", [2e-6, 10e-6]],
  alt: [env.OPENROUTER_MODEL_ALT ?? "openai/gpt-6.1-terra", [1e-6, 5e-6]]
};
let routerOff = false; // no credit left, or the key is refused: not asked again in this process
function router(prefer) {
  if (!env.OPENROUTER_API_KEY || env.SIMHOURS_MODEL_OPENAI_BASE_URL || routerOff) return null;
  const [model, price] = ROUTER[{ examiner: "alt", reader: "strong" }[prefer] ?? prefer] ?? ROUTER.main;
  return { name: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", key: env.OPENROUTER_API_KEY, model, price, json: /^openai\//.test(model), extra: prefer === "main" ? {} : { reasoning: { effort: "low" } } };
}
// The free models, by job. Chosen by measurement (19 Dec, same rules, the examiner's 20 checks): Gemini 3.7 and 3.5 Flash 18/20, Gemini 3 Flash and Qwen4 17/20.
// Building uses the strong ones, whose free quota is small; live traffic is spread over three quotas of its own. Builder, examiner and referee start on different models.
const GEM = (model, price, effort) => ({ name: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: env.GEMINI_API_KEY, model, price, json: true, extra: effort ? { reasoning_effort: effort } : {} });
const NV = (model, price) => ({ name: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", key: env.NVIDIA_API_KEY, model, price, json: false, extra: { chat_template_kwargs: { enable_thinking: false } } });
// The strong Gemini models allow 20 calls a day each, Flash-Lite 500, NVIDIA 40 a minute: the scarce ones are kept for the rules, the code and the cases that
// move money, and a model that says its day is used up is not asked again before tomorrow.
const spent = new Map();
// A model that gave no answer in time is asked last for five minutes: otherwise every ticket waits for it again.
const slow = new Map(), SLOW_MS = 5 * 60000;
export const slowLast = (chain, at = Date.now()) => [...chain.filter(p => !(slow.get(p.model) > at)), ...chain.filter(p => slow.get(p.model) > at)];
export const markSlow = (model, at = Date.now()) => slow.set(model, at + SLOW_MS);
const dayUsed = text => /per day/i.test(text);
function freeChain(prefer, stage) {
  const flash = m => GEM(m, [0.5e-6, 3e-6], "low"), f37 = flash("gemini-3.7-flash"), f36 = flash("gemini-3.6-flash"), f35 = flash("gemini-3.5-flash"), f3 = flash("gemini-3-flash-preview"), lite = GEM(env.LLM_MODEL ?? "gemini-3.1-flash-lite", [0.25e-6, 1.5e-6]),
    lite35 = GEM(env.LLM_STRONG_MODEL ?? "gemini-3.5-flash-lite", [0.3e-6, 2e-6], "low"), qwen = NV("qwen/qwen4-35b-a3b", [0.1e-6, 0.4e-6]), laguna = NV("poolside/laguna-xs-2.1", [0.1e-6, 0.4e-6]), big = NV("nvidia/nemotron-3.5-super-vl-120b-a12b", [0.2e-6, 0.8e-6]), nemo = NV(env.LLM_FALLBACK_MODEL ?? "nvidia/nemotron-3.5-lightning-30b-a3b", [0.05e-6, 0.16e-6]);
  const live = /^app\./.test(stage);
  const chain = prefer === "examiner" ? [f3, f36, f35, big, qwen, lite35, lite, nemo]
    : prefer === "strong" && !live ? (/adjudicate|notices|facts_audit|rules_audit/.test(stage) ? [big, qwen, f36, f35, f3, lite35, lite, nemo] : /clarify|plan_questions/.test(stage) ? [f36, f35, f3, big, laguna, lite35, qwen, lite, nemo] : [f37, f35, f36, f3, laguna, qwen, big, lite35, lite, nemo])
    : prefer === "alt" ? [big, lite35, lite] : prefer === "strong" || prefer === "reader" ? [laguna, lite35, big, lite, qwen] // three readers, three models, each with a limit of its own
    : stage === "app.gather" ? [nemo, laguna, qwen, lite] : stage === "app.third_opinion" ? [nemo, lite, qwen] : [nemo, laguna, big, lite, qwen];
  const today = now().slice(0, 10), fresh = chain.filter(p => p.key && !(env.LLM_SAVE_FLASH === "1" && /flash(-preview)?$/.test(p.model)) /* rehearsals leave the 20-a-day models alone */ && spent.get(p.model) !== today);
  return slowLast(fresh.length ? fresh : chain.filter(p => p.key));
}
const WAIT = Number(env.LLM_WAIT_SCALE ?? 1); // tests shorten the pauses between attempts
// NVIDIA allows about 40 calls a minute for a model. Asking for more only brings refusals, so calls wait for their turn: live ones use at most 30 of
// them, which leaves room for building a change while tickets keep coming.
const lines = new Map();
async function turn(model, live, until) {
  if (!lines.has(model)) lines.set(model, { turns: [], hold: 0 }); const line = lines.get(model), turns = line.turns;
  for (;;) {
    const t = Date.now(); while (turns.length && turns[0] < t - 60000) turns.shift();
    if (t >= line.hold && turns.length < (live ? 30 : 38)) { turns.push(t); return true; }
    if (t + 1000 > until) return false;
    await sleep(Math.min(1000, Math.max(100, until - t)));
  }
}
let active = 0; const waiters = [];
const LIMIT = Number(env.LLM_CONCURRENCY ?? (env.OPENROUTER_API_KEY ? 6 : 3));
async function slot() { if (active < LIMIT) { active++; return; } await new Promise(r => waiters.push(r)); active++; }
function release() { active--; waiters.shift()?.(); }

/**
 * One model call, routed. "prefer" picks the route: "main" (reader, planner, builder) or "alt" (the examiner,
 * which must be a different model from the builder). Every call, ok or not, is a ledger row.
 * Returns { content, model } or null.
 */
export async function llmCall(system, user, { ref = "", stage = "llm", product = "", timeoutMs = 40000, budgetMs = 60000, maxTokens = 1500, json = true, prefer = "main", avoid = null, partial = false } = {}) {
  if (env.LLM_OFF === "1" || !modelsAllowed()) return null;
  if (env.SIMHOURS_MODEL_OPENAI_BASE_URL) await sandboxPick();
  const until = Date.now() + (!env.SIMHOURS_MODEL_OPENAI_BASE_URL && !/^app\./.test(stage) ? Math.max(budgetMs, 600000) : budgetMs); // building is not in a hurry, a customer is
  const free = !env.SIMHOURS_MODEL_OPENAI_BASE_URL;
  let providers = free ? freeChain(prefer, stage) : PROVIDERS();
  if (!free && prefer === "strong") providers = providers.map((p, i) => i ? p : { ...p, model: p.name === "sandbox" ? (sandboxStrong ?? p.model) : (env.LLM_STRONG_MODEL ?? "gemini-3.5-flash-lite"), price: p.name === "gemini" ? [0.3e-6, 2e-6] : p.price, extra: p.name === "gemini" ? { reasoning_effort: "low" } : p.extra });
  // Building a product happens once: a busy strong model is asked again for a few seconds, and then the main model takes over before the weakest.
  // Live decisions ("app.*") keep the plain order: there the readings that must agree have to come from different models.
  const building = prefer === "strong" && !/^app\./.test(stage), holds = !free && (building || prefer === "examiner") ? [2000, 4000, 8000] : [];
  if (!free && building && providers.length > 1) providers.splice(1, 0, PROVIDERS()[0]);
  // The strong model has a quota of its own: when the main one is rate limited it reads the customer before the weakest does.
  // Not for the third opinion, which must not be the first reader again.
  if (!free && (prefer === "main" || prefer === "reader") && stage !== "app.third_opinion" && providers.length > 1 && providers[0].name === "gemini") providers.splice(1, 0, { ...providers[0], model: env.LLM_STRONG_MODEL ?? "gemini-3.5-flash-lite", price: [0.3e-6, 2e-6], extra: { reasoning_effort: "low" } });
  // The examiner is the main model, never the builder's: the weakest model wrote checks with wrong dates, and right code failed them.
  if (!free && prefer === "examiner") providers = providers.map(p => p.name === "sandbox" ? { ...p, model: sandboxAlt ?? p.model } : p.name === "gemini" ? { ...p, extra: { reasoning_effort: "low" } } : p);
  if (avoid && providers.some(p => p.model !== avoid)) providers = providers.filter(p => p.model !== avoid);
  if (!free && prefer === "alt") providers = providers.length > 1 ? [...providers.slice(1), providers[0]] : providers.map(p => ({ ...p, model: sandboxAlt ?? p.model }));
  const first = router(prefer);
  if (first && first.model !== avoid) { providers.unshift(first); if (building) timeoutMs = Math.max(timeoutMs, 110000); } // a better model takes longer over a long answer
  if (free && (building || prefer === "examiner")) { timeoutMs = 60000; } // a free model that takes longer is stuck in a queue: the next one is asked
  if (free && /^app\./.test(stage)) timeoutMs = Math.min(timeoutMs, 15000); // a customer is waiting: the models that work answer in 1 to 4 seconds
  const live = /^app\./.test(stage); if (live || !free) await slot();
  try {
    for (let round = 0; Date.now() < until; round++) {
      for (let i = 0; i < providers.length; i++) {
        const p = providers[i];
        if (p.name === "nvidia" && free && !(await turn(p.model, live, Math.min(until, Date.now() + (i < providers.length - 1 ? 4000 : 1e9))))) continue;
        const t0 = Date.now();
        try {
          const r = await fetch(p.url, { method: "POST", signal: AbortSignal.timeout(Math.min(free && !live && /laguna|qwen|super/.test(p.model) ? 290000 /* slow with long answers, and nobody is waiting */ : timeoutMs, Math.max(3000, until - Date.now()))),
            headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: p.model, temperature: 0, max_tokens: maxTokens, ...(json && p.json ? { response_format: { type: "json_object" } } : {}), ...(p.extra ?? {}),
              messages: [{ role: "system", content: system + (json ? "\nReply with the JSON object only." : "") }, { role: "user", content: user }] }) });
          if (r.status === 429 && free && dayUsed(await r.clone().text().catch(() => ""))) { spent.set(p.model, now().slice(0, 10)); trace("llm", "llm.day_used", { model: p.model }); }
          if (r.status === 429 && p.name === "nvidia") lines.get(p.model).hold = Date.now() + 10000;
          if (!r.ok) { ledger({ stage, order_id: ref, product_id: product, harness: p.name, model: p.model, ms: Date.now() - t0, outcome: `http ${r.status}`, ref });
            if (p.name === "openrouter" && [401, 402, 403].includes(r.status)) { routerOff = true; trace("llm", "llm.openrouter_off", { status: r.status }); continue; }
            if (i === 0 && holds.length && (r.status === 429 || r.status >= 500)) { await sleep(WAIT * holds.shift()); i--; }
            continue; }
          const j = await r.json();
          const content = j.choices?.[0]?.message?.content ?? "";
          const u = j.usage ?? {};
          let ok = !!content.trim(), parsed;
          if (json) { const m = content.match(/\{[\s\S]*\}/); try { parsed = m ? JSON.parse(m[0]) : null; } catch { parsed = null; } if (!parsed && partial) { parsed = completeItems(content); if (parsed) trace("llm", "llm.cut_off", { model: p.model, stage }); } ok = !!parsed; }
          ledger({ stage, order_id: ref, product_id: product, harness: p.name, model: p.model, tokens_in: u.prompt_tokens, tokens_out: u.completion_tokens, cost_usd: p.name === "openrouter" && Number.isFinite(u.cost) ? u.cost : (u.prompt_tokens ?? 0) * p.price[0] + (u.completion_tokens ?? 0) * p.price[1], ms: Date.now() - t0, outcome: ok ? "ok" : "unparseable", ref });
          if (ok) return { content, parsed, model: p.model, provider: p.name };
        } catch (e) { if (free && e.name === "TimeoutError") { markSlow(p.model); trace("llm", "llm.slow", { model: p.model, ms: Date.now() - t0 }); }
          ledger({ stage, order_id: ref, product_id: product, harness: p.name, model: p.model, ms: Date.now() - t0, outcome: `error ${e.name}`, ref }); }
      }
      await sleep(WAIT * Math.min(8000, 1500 * 2 ** round));
    }
    return null;
  } finally { if (live || !free) release(); }
}

/** An answer cut off at the length limit: {"cases": [...]} with the items that are complete, or null when there is none. Only for lists where a shorter one is still right. */
export function completeItems(text) {
  const from = text.indexOf("{"); if (from < 0) return null;
  let inside = false, skip = false, end = -1; const open = [];
  for (let i = from; i < text.length; i++) { const c = text[i];
    if (skip) { skip = false; continue; } if (inside) { if (c === "\\") skip = true; else if (c === '"') inside = false; continue; }
    if (c === '"') inside = true; else if (c === "{" || c === "[") open.push(c);
    else if (c === "}" || c === "]") { open.pop(); if (c === "}" && open.join("") === "{[") end = i + 1; if (!open.length) break; } }
  if (end < 0) return null;
  try { return JSON.parse(`${text.slice(from, end)}]}`); } catch { return null; }
}

export async function llmJSON(system, user, opts = {}) {
  const r = await llmCall(system, user, { ...opts, json: true });
  return r?.parsed ?? null;
}
