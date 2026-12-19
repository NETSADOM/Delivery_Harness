// Relay transport: connect out to Sim Hours, long-poll the inbox, ack, dispatch, reply.
import { Mcp, env, trace, sleep } from "./infra.mjs";
import { tools, webhook } from "./harness.mjs";

const POLLERS = Number(env.RELAY_POLLERS ?? 3); // at most 4 may wait at once
let stopping = false, inflight = 0;
/** Stop taking new items and wait (up to maxMs) for items already claimed to be answered. */
export async function drainRelay(maxMs = 90000) {
  stopping = true;
  trace("relay", "relay.draining", { inflight });
  const t = Date.now();
  while (inflight > 0 && Date.now() - t < maxMs) await sleep(250);
  trace("relay", "relay.drained", { inflight, ms: Date.now() - t });
}

export async function startRelay() {
  const relay = new Mcp(`${env.SIMHOURS_HOST}/api/mcp/relay`, env.SIMHOURS_RELAY_KEY, "relay");
  await relay.listTools();
  trace("relay", "relay.connected", { tools: Object.keys(relay.tools) });
  const replyTo = async (id, payload) => {
    for (let a = 0; a < 4; a++) {
      try { const r = await relay.call("endpoint_reply", { message_id: id, ...payload }, { timeoutMs: 15000, retries: 1 }); trace(id, "relay.replied", { r }); return; }
      catch (e) { trace(id, "relay.reply_error", { error: e.message }); await sleep(500 * 2 ** a); }
    }
  };

  async function handle(item) {
    inflight++;
    try { return await handleInner(item); } finally { inflight--; }
  }
  async function handleInner(item) {
    const id = item.message_id;
    const dl = item.deadline, dn = typeof dl === "number" ? (dl < 1e12 ? dl * 1000 : dl) : Date.parse(dl ?? "");
    const deadlineMs = Number.isFinite(dn) ? dn : undefined;
    trace(id, "relay.item", { kind: item.kind, tool: item.tool, type: item.type, run_id: item.run_id, deadline: item.deadline, args: item.args, webhook_id: item.webhook_id, body: item.body, request: item.request });
    try {
      if (item.kind === "call" || item.kind === "health") {
        const name = item.tool ?? "describe";
        const fn = tools[name];
        if (!fn) return replyTo(id, { error: { code: "unknown_tool", message: `no tool ${name}` } });
        const out = await fn({ ...(item.args ?? {}), run_id: item.args?.run_id ?? item.run_id }, { deadlineMs });
        trace(id, "relay.output", { tool: name, out });
        return replyTo(id, { output: out });
      }
      if (item.kind === "webhook") {
        // Answer within 10 s; slow work continues and its effects are keyed, so a retry is safe.
        const work = webhook({ run_id: item.run_id, webhook_id: item.webhook_id ?? id, type: item.type, body: item.body });
        const ok = await Promise.race([work.then(() => true, () => false), sleep(7000).then(() => true)]);
        return replyTo(id, ok ? { output: {} } : { error: { code: "retry_later", message: "processing failed; please retry" } });
      }
      if (item.kind === "probe") {
        trace(id, "relay.probe", { request: item.request });
        return replyTo(id, { output: { status: 200, body: { ok: true, name: "halden-factory" } } });
      }
      return replyTo(id, { error: { code: "unknown_kind" } });
    } catch (e) {
      trace(id, "relay.handler_error", { error: e.message, stack: e.stack?.split("\n").slice(0, 4) });
      return replyTo(id, { error: { code: "internal_error", message: e.message.slice(0, 400) } });
    }
  }

  async function poller(n) {
    while (!stopping) {
      try {
        const r = await relay.call("endpoint_inbox_next", { wait_s: 20 }, { timeoutMs: 35000, retries: 0 });
        if (stopping && r?.item) { trace(r.item.message_id, "relay.left_for_next_process", {}); continue; } // not acked: offered again
        const item = r?.item ?? (r?.message_id ? r : null);
        if (!item) continue;
        const ack = () => relay.call("endpoint_inbox_ack", { message_id: item.message_id }, { timeoutMs: 10000 }).catch(e => trace(item.message_id, "relay.ack_error", { error: e.message }));
        // Quick items (health, describe, order_status) have ~2 s: reply first, ack after, so the two calls
        // don't compete. Slow items (deliver, submit_order, webhooks) are acked first so they aren't re-offered.
        const quick = item.kind === "health" || ["describe", "order_status"].includes(item.tool);
        if (quick) handle(item).finally(ack);
        else { ack(); handle(item); } // do not block the poller
      } catch (e) {
        trace("relay", "relay.poll_error", { poller: n, error: e.message });
        await sleep(2000);
      }
    }
  }
  for (let i = 0; i < Math.min(POLLERS, 4); i++) poller(i);
}
