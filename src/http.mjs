// HTTPS transport: the front door as an MCP server over Streamable HTTP (JSON responses), plus the
// app's webhook address. Used in the Sim Hours sandbox (serves on $PORT) and anywhere a public address
// exists. Every call and webhook is checked with Standard Webhooks signatures when a secret is set:
// v1,<base64 HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<raw body>">, timestamp within 5 minutes,
// and the same webhook-id is never acted on twice.
import http from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env, trace, db, now, HARNESS } from "./infra.mjs";
import { tools, webhook } from "./harness.mjs";

const TOOL_SCHEMAS = [
  { name: "describe", description: "Health check: contract version, name, version.", inputSchema: { type: "object", properties: {} } },
  { name: "submit_order", description: "Place an order (new_product or change). Answers at once; works in the background.",
    inputSchema: { type: "object", properties: { order_id: { type: "string" }, run_id: { type: "string" }, kind: { type: "string", enum: ["new_product", "change"] }, product_id: { type: "string" }, client_name: { type: "string" }, request_text: { type: "string" }, world: { type: "object" }, virtual_now: { type: "string" }, model_gateway: { type: "object" } }, required: ["order_id", "kind"] } },
  { name: "order_status", description: "State of an order.", inputSchema: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] } },
  { name: "deliver", description: "Pass one live request to the product's live version.",
    inputSchema: { type: "object", properties: { product_id: { type: "string" }, request_id: { type: "string" }, kind: { type: "string" }, virtual_now: { type: "string" }, payload: { type: "object" } }, required: ["product_id", "request_id", "kind"] } }
];

/** Standard Webhooks verification. Returns null when valid, or the reason it is not. */
export function verifySignature(secret, headers, raw) {
  if (!secret) return null; // no secret configured: accept (relay-style deployments)
  const id = headers["webhook-id"], ts = headers["webhook-timestamp"], sig = headers["webhook-signature"];
  if (!id || !ts || !sig) return "missing signature headers";
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return "timestamp too far off";
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = createHmac("sha256", key).update(`${id}.${ts}.${raw}`).digest();
  for (const part of String(sig).split(" ")) {
    const [v, b64] = part.split(",");
    if (v !== "v1" || !b64) continue;
    const got = Buffer.from(b64, "base64");
    if (got.length === want.length && timingSafeEqual(got, want)) return null;
  }
  return "bad signature";
}

// Signed call ids already answered: a retry with the same webhook-id gets the first answer back.
db.exec("CREATE TABLE IF NOT EXISTS calls (webhook_id TEXT PRIMARY KEY, response TEXT, created TEXT)");

const readBody = req => new Promise((res, rej) => { const c = []; req.on("data", d => c.push(d)); req.on("end", () => res(Buffer.concat(c).toString("utf8"))); req.on("error", rej); });
const json = (res, code, obj, extra = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...extra }); res.end(JSON.stringify(obj)); };

export function startHttp({ port = Number(env.PORT ?? 8080), secret = env.SIMHOURS_SIGNING_SECRET ?? env.FRONT_DOOR_SECRET ?? env.WEBHOOK_SECRET } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://x");
      if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/healthz")) return json(res, 200, await tools.describe());
      if (req.method === "DELETE") { res.writeHead(200); return res.end(); }
      if (req.method === "GET") { res.writeHead(405, { Allow: "POST" }); return res.end(); } // no server-initiated stream

      const raw = await readBody(req);
      // Webhooks to the app: /webhooks/<product_id> (the release's webhook_url).
      if (url.pathname.startsWith("/webhooks")) {
        const productId = decodeURIComponent(url.pathname.split("/")[2] ?? "") || null;
        const appSecret = productId ? db.prepare("SELECT v FROM kv WHERE k=?").get(`product:${productId}`) : null;
        const wsecret = appSecret ? JSON.parse(appSecret.v)?.world?.webhook_secret : null;
        const bad = verifySignature(wsecret, req.headers, raw);
        if (bad) { trace("http", "webhook.rejected", { why: bad, productId }); return json(res, 401, { error: bad }); }
        const evt = JSON.parse(raw || "{}");
        const id = req.headers["webhook-id"] ?? `${evt.type}:${JSON.stringify(evt.data ?? {})}`;
        const work = webhook({ product_id: productId, webhook_id: id, type: evt.type, body: evt });
        // Answer 2xx within 10 s; slow work continues, and its effects are keyed so a retry is safe.
        const ok = await Promise.race([work.then(() => true, () => false), new Promise(r => setTimeout(() => r(true), 7000))]);
        return ok ? json(res, 200, { ok: true }) : json(res, 503, { error: "retry later" });
      }

      // The front door: MCP JSON-RPC.
      const bad = verifySignature(secret, req.headers, raw);
      if (bad) { trace("http", "call.rejected", { why: bad }); return json(res, 401, { error: bad }); }
      const msg = JSON.parse(raw || "{}");
      if (Array.isArray(msg)) return json(res, 400, { error: "batches not supported" });
      if (msg.id === undefined || msg.id === null) { res.writeHead(202); return res.end(); } // notification
      const session = req.headers["mcp-session-id"] ?? `s-${Date.now().toString(36)}`;
      const reply = result => json(res, 200, { jsonrpc: "2.0", id: msg.id, result }, { "Mcp-Session-Id": session });
      if (msg.method === "initialize")
        return reply({ protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: HARNESS.name, version: HARNESS.version } });
      if (msg.method === "ping") return reply({});
      if (msg.method === "tools/list") return reply({ tools: TOOL_SCHEMAS });
      if (msg.method !== "tools/call") return json(res, 200, { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } });

      const { name, arguments: args = {} } = msg.params ?? {};
      const wid = req.headers["webhook-id"];
      if (wid) { // the same signed call twice: answer the first result, change nothing
        const prior = db.prepare("SELECT response FROM calls WHERE webhook_id=?").get(wid);
        if (prior) { trace(wid, "http.repeat_call", { tool: name }); return reply(JSON.parse(prior.response)); }
      }
      const fn = tools[name];
      if (!fn) return reply({ isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] });
      const deadlineMs = name === "deliver" ? Date.now() + Number(args.deadline_s ?? env.DELIVER_DEADLINE_S ?? 60) * 1000 : undefined;
      trace(wid ?? `http-${msg.id}`, "http.call", { tool: name, args });
      const out = await fn(args, { deadlineMs });
      const result = { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
      if (wid) db.prepare("INSERT OR IGNORE INTO calls(webhook_id,response,created) VALUES(?,?,?)").run(wid, JSON.stringify(result), now());
      return reply(result);
    } catch (e) {
      trace("http", "http.error", { error: e.message });
      if (!res.headersSent) json(res, 500, { error: e.message.slice(0, 300) });
    }
  });
  return new Promise(r => server.listen(port, "0.0.0.0", () => { trace("http", "http.listening", { port }); r(server); }));
}
