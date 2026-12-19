// The app's view of the world's services: schema-driven argument mapping, retries, exactly-once effects,
// and normalizers that turn whatever shape the services return into what the policy engine needs.
import { db, now, trace, sleep, sha } from "../infra.mjs";

const SYN = {
  ticket_id: ["ticket_id", "ticket", "id"],
  order_id: ["order_id", "order", "order_number", "order_no", "id"],
  email: ["email", "customer_email"],
  customer: ["customer_email", "email", "customer_id", "customer"],
  text: ["body", "text", "message", "content", "reply", "note"],
  status: ["status", "state"],
  days: ["days", "window_days", "last_days", "since_days", "lookback_days"],
  amount: ["amount", "amount_usd", "amount_cents", "value"],
  line_id: ["line_id", "line", "item_id", "line_item_id", "sku"],
  channel: ["channel", "channel_id", "room"],
  summary: ["summary", "subject", "title", "description", "reason"],
  reason: ["reason", "memo", "note", "description"],
  idempotency_key: ["idempotency_key", "idempotencyKey"],
  free: ["free", "prepaid", "free_label", "waive_fee"],
  part_id: ["part_id", "part", "component"],
  query: ["query", "q", "search"],
  subject: ["subject", "title"]
};

export function mapArgs(tool, values) {
  const props = tool?.inputSchema?.properties;
  if (!props) return values;
  const out = {};
  for (const [prop, schema] of Object.entries(props)) {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined || v === null) continue;
      if (k === prop || (SYN[k] ?? []).includes(prop)) {
        if (k === "amount") out[prop] = /cents/i.test(prop) || schema.type === "integer" ? Math.round(v) : Math.round(v) / 100;
        else out[prop] = v;
        break;
      }
    }
  }
  return out;
}

export class World {
  constructor(mcp, corr = "world") { this.mcp = mcp; this.corr = corr; this.refusals = 0; }
  // When a run ends its token stops working. Nothing more is sent with it then: no retries, no background work.
  #over(e) {
    const said = /\brun\b.{0,20}\b(has ended|is over|ended|closed|finished|completed)\b|run_(ended|closed|finished|over)|token.{0,20}(revoked|expired)/i.test(e.message);
    this.refusals = e.status === 401 ? this.refusals + 1 : 0;
    if (said || this.refusals >= 3) { this.ended = true; trace(this.corr, "world.run_over", { error: e.message.slice(0, 200) }); }
    return this.ended;
  }
  async tools() { return this.mcp.tools ?? (await this.mcp.listTools()); }
  has(name) { return !!this.mcp.tools?.[name]; }
  async call(name, values = {}, { corr = this.corr, deadline = Date.now() + 60000 } = {}) {
    if (this.ended) throw Object.assign(new Error("the run is over"), { ended: true, retry: false });
    const tools = await this.tools();
    const args = mapArgs(tools[name], values);
    const req = tools[name]?.inputSchema?.required ?? [];
    if (req.includes("idempotency_key") && !args.idempotency_key) {
      const k = Object.keys(tools[name].inputSchema.properties).find(p => /idempotency/i.test(p)) ?? "idempotency_key";
      args[k] = `auto:${name}:${sha(JSON.stringify(args))}:${corr}`;
    }
    const missing = req.filter(p => args[p] === undefined || args[p] === null || args[p] === "");
    if (missing.length) {
      trace(corr, "world.contract_missing", { tool: name, missing, have: Object.keys(args) });
      throw Object.assign(new Error(`${name}: missing required ${missing.join(", ")}`), { retry: false });
    }
    for (let a = 0; ; a++) {
      try {
        const t0 = Date.now();
        let r = await this.mcp.call(name, args, { timeoutMs: Math.max(5000, Math.min(30000, deadline - Date.now())), retries: 1 });
        if (r && typeof r === "object" && "ok" in r && ("data" in r || "error" in r)) {
          if (r.ok === false) { const msg = JSON.stringify(r.error ?? r).slice(0, 400); throw Object.assign(new Error(`${name}: ${msg}`), { retry: /503|unavailable|timeout|temporar|outage/i.test(msg) }); }
          r = r.data?.response !== undefined ? r.data.response : r.data;
        }
        // An outage can come back as a normal result ({error:"service_unavailable", status:503}).
        // Never treat that as data: retry it like a thrown error. (Run 1: TK-122 was answered
        // from an empty "ticket" built out of a 503.) Business errors such as out_of_stock pass.
        if (r && typeof r === "object" && r.error && (Number(r.status) >= 500 || Number(r.status) === 429
            || /unavailable|timeout|temporar|outage|rate.?limit|overloaded|internal/i.test(JSON.stringify(r.error)))) {
          throw Object.assign(new Error(`${name}: ${JSON.stringify(r).slice(0, 300)}`), { retry: true });
        }
        this.refusals = 0;
        trace(corr, "world.call", { tool: name, args, ms: Date.now() - t0, result: r });
        return r;
      } catch (e) {
        const transient = e.retry || /^[\w.-]+( error)?:?\s*$/.test(e.message) /* an error without a word of explanation is the service failing, not an answer */ || e.message === "fetch failed" || e.status >= 500 || e.name === "TimeoutError" || /503|unavailable|timeout|temporar/i.test(e.message);
        trace(corr, "world.error", { tool: name, args, error: e.message, transient, attempt: a });
        if (this.#over(e)) throw Object.assign(e, { ended: true, retry: false });
        if (!transient || Date.now() + 2000 * 2 ** a > deadline - 5000) throw e;
        await sleep(Math.min(8000, 2000 * 2 ** a)); // 2, 4, 8 s
      }
    }
  }
  /** A side effect done at most once per business key, across retries, duplicates and versions. */
  async effect(key, name, values, opts) {
    const prior = db.prepare("SELECT result FROM effects WHERE key=?").get(key);
    if (prior) { trace(opts?.corr ?? this.corr, "effect.skip_duplicate", { key, tool: name }); return JSON.parse(prior.result); }
    const r = await this.call(name, { ...values, idempotency_key: key }, opts);
    db.prepare("INSERT OR IGNORE INTO effects(key,tool,result,created) VALUES(?,?,?,?)").run(key, name, JSON.stringify(r ?? null), now());
    return r;
  }
}

// ---------- normalizers ----------
const get = (o, ...keys) => { for (const k of keys) { const v = k.split(".").reduce((x, p) => (x == null ? x : x[p]), o); if (v !== undefined && v !== null && v !== "") return v; } return undefined; };
export function cents(v, key = "") {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v === "string") v = Number(v.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(v)) return undefined;
  // The world's money is in minor units (integers). A value with decimals is in major units.
  return Number.isInteger(v) ? v : Math.round(v * 100);
}
function centsOf(o, ...keys) { for (const k of keys) { const v = get(o, k); if (v !== undefined) return cents(v, k); } return undefined; }
const unwrap = (r, ...keys) => (r && typeof r === "object" ? get(r, ...keys) ?? r : r);

export function normTicket(raw) {
  const t = unwrap(raw, "ticket");
  const msgs = get(t, "messages", "thread", "comments", "conversation") ?? [];
  const msgText = m => (typeof m === "string" ? m : get(m, "body", "text", "message", "content") ?? "");
  const fromCustomer = m => !/agent|support|staff|internal|system|halden/i.test(String(get(m, "author", "from", "role", "sender", "author_type") ?? "customer"));
  const customerMsgs = msgs.filter(m => typeof m === "string" || (fromCustomer(m) && !get(m, "internal", "is_internal")));
  // Some desks leave the inner record's text empty and give the message beside it.
  const body = get(t, "body", "description", "text", "message", "content") || (raw && raw !== t && typeof raw === "object" && typeof get(raw, "text", "body", "message") === "string" ? get(raw, "text", "body", "message") : "") || "";
  const parts = [body, ...customerMsgs.map(msgText)].filter(Boolean);
  const uniq = [...new Set(parts)];
  return {
    id: String(get(t, "id", "ticket_id") ?? ""),
    subject: get(t, "subject", "title") ?? "",
    text: uniq.join("\n---\n"),
    latest: uniq.at(-1) ?? "",
    thread: msgs.map(m => (typeof m === "string" ? `customer: ${m}` : `${get(m, "author", "from", "role", "sender") ?? "?"}: ${msgText(m)}`)).join("\n"),
    email: get(t, "customer_email", "requester_email", "email", "customer.email", "requester.email", "from.email", "from"),
    customerId: get(t, "customer_id", "customer.id", "requester.id", "customer"),
    name: get(t, "customer_name", "customer.name", "requester.name"),
    orderNumber: get(t, "order_id", "order_number", "fields.order_number"),
    createdAt: get(t, "created_at", "opened_at", "createdAt", "created"),
    status: get(t, "status"),
    raw: t
  };
}

export function normOrder(raw) {
  const o = unwrap(raw, "order");
  if (!o || typeof o !== "object" || get(o, "error", "not_found")) return null;
  const rawLines = get(o, "lines", "items", "line_items") ?? [];
  const lines = (Array.isArray(rawLines) ? rawLines : Object.values(rawLines)).filter(l => !/^ship/i.test(String(get(l, "line_id", "id", "sku") ?? ""))).map((l, i) => ({
    id: String(get(l, "id", "line_id", "sku") ?? `L${i + 1}`),
    sku: get(l, "sku", "product_id"),
    name: get(l, "name", "title", "product_name", "description") ?? "",
    qty: get(l, "quantity", "qty") ?? 1,
    paidCents: centsOf(l, "price_paid_cents", "paid_cents", "price_paid", "paid", "amount_paid", "price_cents", "price", "amount") ?? 0,
    finalSale: !!get(l, "final_sale", "is_final_sale", "finalSale"),
    refundedCents: get(l, "remaining") !== undefined && centsOf(l, "paid") !== undefined ? centsOf(l, "paid") - centsOf(l, "remaining")
      : (centsOf(l, "refunded_cents", "amount_refunded_cents", "already_refunded", "amount_refunded", "refunded") ?? 0) + (centsOf(l, "credited") ?? 0),
    kitParts: (get(l, "kit_parts", "parts", "kit.parts", "components") ?? []).map((p, j) => ({
      id: String(get(p, "id", "part_id", "sku", "name") ?? `P${j + 1}`),
      name: get(p, "name", "title") ?? "",
      listCents: centsOf(p, "list_price_cents", "list_price", "list", "price") ?? 0
    }))
  }));
  return {
    id: String(get(o, "id", "order_id", "order_number")),
    email: get(o, "customer_email", "email", "customer.email"),
    customerId: typeof get(o, "customer") === "string" ? get(o, "customer") : get(o, "customer_id", "customer.id"),
    deliveredAt: get(o, "delivered_at", "delivery_date", "delivered_on", "delivered"),
    shippingCents: centsOf(o, "shipping_fee_cents", "shipping_fee", "shipping_cents", "shipping", "shipping_paid") ?? (Array.isArray(rawLines) ? 0 : centsOf(rawLines, "SHIP.remaining", "SHIP.paid")) ?? 0,
    gift: !!get(o, "gift", "is_gift", "gift_order"),
    openDispute: !!get(o, "open_dispute", "dispute_open", "has_open_dispute", "dispute.open") || get(o, "dispute.status") === "open",
    lines,
    raw: o
  };
}

export function countReturns(raw) {
  if (Array.isArray(raw)) return raw.length;
  const r = get(raw, "count", "total", "returns_count");
  if (typeof r === "number") return r;
  const list = get(raw, "returns", "items", "results");
  return Array.isArray(list) ? list.length : 0;
}

export function listOrders(raw) {
  const list = Array.isArray(raw) ? raw : get(raw, "orders", "results", "items") ?? [];
  return list.map(x => (typeof x === "string" ? { id: x } : { id: String(get(x, "id", "order_id", "order_number")), raw: x }));
}
