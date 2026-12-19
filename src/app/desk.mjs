// The Halden Trail refund desk: one released version of the product. Stateless apart from the shared store,
// so two versions can run side by side during a switch without paying anyone twice.
import { db, now, trace, sha, kvGet, kvSet } from "../infra.mjs";
import { World, normTicket, normOrder, countReturns, listOrders } from "./world.mjs";
import { extract, matchItems } from "./extract.mjs";
import { decide, policyFor, money } from "./policy.mjs";

const SIGN = "\n\nHalden Trail Support";
const CLAUSE = { R1: "R1 (30-day returns)", R2: "R2 (late returns)", R3: "R3 (defects)", R4: "R4 (final sale)", R5: "R5 (shipping and label)", R6: "R6 (refund cap)", R7: "R7 (incomplete returns)", R8: "R8 (gifts)", R9: "R9 (identification)", R10: "R10 (approval)", R11: "R11 (hand to a person)", R12: "R12 (kits)" };
const cite = rules => rules.filter(r => CLAUSE[r]).map(r => CLAUSE[r]).join(", ");

export function createDesk({ version, productId, mold, worldMcp }) {
  const world = new World(worldMcp, productId);
  const policies = mold.policies; // [{...params, id, effectiveFrom}]
  const approvalChannel = mold.settings?.approvalChannel ?? "#refund-approvals";

  async function helpdesk(name, values, ctx) { return world.call(name, values, ctx); }

  async function reply(ticketId, text, ctx, key) {
    return world.effect(`reply:${ticketId}:${key}`, "helpdesk_reply", { ticket_id: ticketId, text: text + SIGN }, ctx);
  }
  async function note(ticketId, text, ctx, key) {
    return world.effect(`note:${ticketId}:${key}`, "helpdesk_note", { ticket_id: ticketId, text }, ctx);
  }
  async function setStatus(ticketId, status, ctx) { return helpdesk("helpdesk_set_status", { ticket_id: ticketId, status, idempotency_key: `status:${ticketId}:${status}:${ctx.corr}` }, ctx); }

  async function findOrder(t, ex, ctx) {
    const num = ex.orderNumber ?? t.orderNumber;
    if (num) {
      try {
        const o = normOrder(await world.call("payments_get_order", { order_id: String(num) }, ctx));
        if (o) return o;
      } catch (e) { trace(ctx.corr, "order.lookup_failed", { num, error: e.message }); }
    }
    // R9: an email that matches the order. The ticket's own sender email, or one written in the message.
    for (const email of [...new Set([t.email, ex.email].filter(Boolean))]) {
      try {
        const list = listOrders(await world.call("payments_find_orders", { query: email }, ctx));
        if (!list.length) continue;
        const orders = [];
        for (const o of list.slice(0, 5)) {
          const full = normOrder(o.raw?.lines ? o.raw : await world.call("payments_get_order", { order_id: o.id }, ctx));
          if (full) orders.push(full);
        }
        if (orders.length === 1) return orders[0];
        const hit = orders.filter(o => matchItems(o, ex).length);
        if (hit.length >= 1) return hit.sort((a, b) => String(b.deliveredAt).localeCompare(String(a.deliveredAt)))[0];
      } catch (e) { trace(ctx.corr, "order.find_failed", { error: e.message }); }
    }
    return null;
  }

  /** Everything needed to carry out a decision later (after approval) without re-reading the customer's text. */
  function planOf(d, t, order) {
    return { outcome: d.outcome, amountCents: d.amountCents, itemsCents: d.itemsCents, shippingCents: d.shippingCents, lines: d.lines, rules: d.rules,
      policy: d.policy, ticketId: t.id, orderId: order.id, email: order.email ?? t.email, customerId: t.customerId ?? order.customerId, sku: order.lines.find(l => l.id === d.lines?.[0]?.lineId)?.sku, haldenError: d.haldenError ?? (d.shippingCents > 0 || d.rules.includes("R3")), day: d.day };
  }

  async function executeMoney(plan, ctx) {
    const base = `ht:${plan.orderId}:${plan.lines.map(l => `${l.lineId}${l.partId ? "." + l.partId : ""}`).join("+")}`;
    if (plan.outcome === "refund") {
      // One refund call per line; the label fee comes off the first line; shipping goes with the first line.
      let fee = plan.lines.reduce((s, l) => s + l.cents, 0) - plan.itemsCents; // label fee
      for (const [i, l] of plan.lines.entries()) {
        const take = Math.min(fee, l.cents); fee -= take;
        const itemAmt = l.cents - take;
        const tag = `${l.lineId}${l.partId ? "." + l.partId : ""}`;
        const ship = i === 0 ? plan.shippingCents : 0;
        const tool = world.mcp.tools?.payments_refund;
        const shipProp = Object.keys(tool?.inputSchema?.properties ?? {}).find(k => /shipping/i.test(k));
        if (itemAmt > 0) {
          // The service refuses more than the line's remaining paid amount, so the item and the shipping fee go
          // separately unless the tool has its own shipping field.
          const values = { order_id: plan.orderId, line_id: l.lineId, amount: itemAmt, reason: `Returns policy ${cite(plan.rules)}` };
          if (ship && shipProp) values[shipProp] = /amount|cents/i.test(shipProp) ? (/cents/i.test(shipProp) ? ship : ship / 100) : true;
          await world.effect(`${base}:refund:${tag}`, "payments_refund", values, ctx);
        }
        if (ship && !shipProp) {
          try {
            await world.effect(`${base}:refund-shipping`, "payments_refund", { order_id: plan.orderId, line_id: "SHIP", amount: ship, reason: "Original shipping fee, R5" }, ctx);
          } catch (e) {
            trace(ctx.corr, "refund.shipping_failed", { error: e.message });
            await note(plan.ticketId, `The item was refunded, but the service refused the ${money(ship)} shipping refund (${e.message.slice(0, 150)}). Please refund the shipping fee by hand (R5).`, ctx, "shipping-manual");
          }
        }
      }
    } else if (plan.outcome === "credit") {
      await world.effect(`${base}:credit`, "payments_credit", { order_id: plan.orderId, line_id: plan.lines[0]?.lineId, customer: plan.customerId ?? plan.email, amount: plan.amountCents, reason: `Store credit, ${cite(plan.rules)}` }, ctx);
    } else if (plan.outcome === "exchange") {
      await world.effect(`${base}:exchange`, "payments_exchange", { order_id: plan.orderId, line_id: plan.lines[0].lineId, sku: plan.sku, reason: `Exchange, ${cite(plan.rules)}` }, ctx);
    }
    // R5: the label is free when it is Halden's error. Otherwise the $8 fee is already taken off the refund,
    // so no charged label is created (a charged label would take the fee a second time).
    if (world.has("payments_label") && plan.haldenError) {
      await world.effect(`${base}:label`, "payments_label", { order_id: plan.orderId, line_id: plan.lines[0].lineId, free: plan.haldenError }, ctx).catch(e => trace(ctx.corr, "label.failed", { error: e.message }));
    }
  }

  function doneText(plan) {
    const amt = money(plan.amountCents);
    const label = plan.haldenError ? "Your return label is free, and we have refunded the original shipping fee." : "An $8 return label fee has been deducted.";
    if (plan.outcome === "refund") return `We have refunded ${amt} to your original payment method. ${label}\n\nThis follows our returns policy: ${cite(plan.rules)}.`;
    if (plan.outcome === "credit") return `We have issued ${amt} in store credit.${plan.rules.includes("R8") ? " As the item was a gift, we can offer store credit rather than a refund." : ""} ${plan.haldenError ? "" : "An $8 return label fee has been deducted."}\n\nThis follows our returns policy: ${cite(plan.rules)}.`;
    return `We have set up an exchange for your item. ${label}\n\nThis follows our returns policy: ${cite(plan.rules)}.`;
  }

  async function finish(plan, ctx) {
    await executeMoney(plan, ctx);
    await reply(plan.ticketId, doneText(plan), ctx, `done:${plan.outcome}`);
    await setStatus(plan.ticketId, "solved", ctx);
  }

  async function handleTicket(delivery, ctx) {
    const p = delivery.payload ?? {};
    const tid = p.ticket_id ?? p.ticket?.id ?? p.id;
    let raw = p.ticket ?? p;
    if (tid) { try { raw = await helpdesk("helpdesk_get_ticket", { ticket_id: String(tid) }, ctx); } catch (e) { trace(ctx.corr, "ticket.fetch_failed", { error: e.message }); } }
    const t = normTicket(raw);
    if (!t.id && tid) t.id = String(tid);
    if (!t.text && p.text) t.text = t.latest = p.text;
    const openedAt = t.createdAt ?? delivery.virtual_now;

    // The same ticket content seen before (a re-sent request under a new id) gets the first answer back.
    const tkey = `${t.id}:${sha(t.latest || t.text)}`;
    const seen = db.prepare("SELECT result FROM tickets WHERE ticket_key=?").get(tkey);
    if (seen) { trace(ctx.corr, "ticket.duplicate", { tkey }); return JSON.parse(seen.result); }

    const ex = await extract(t, { ref: ctx.corr });
    trace(ctx.corr, "ticket.extracted", { ticket: t.id, ex });
    const order = await findOrder(t, ex, ctx);
    let returns = 0;
    if (order) {
      try { returns = countReturns(await helpdesk("helpdesk_customer_returns", { customer: order.customerId ?? t.customerId ?? order.email ?? t.email, days: 90 }, ctx)); }
      catch (e) { trace(ctx.corr, "returns.lookup_failed", { error: e.message }); }
    }
    const items = matchItems(order, { ...ex, text: `${t.subject}\n${t.text}` });
    const P = policyFor(policies, openedAt);
    const exP = { ...ex, items, safety: ex.safety, legal: ex.legal };
    if (order && ex.dispute) order.openDispute = order.openDispute || ex.dispute;
    let d = decide({ now: openedAt, order, returnsLast90: returns, ex: exP }, P);
    trace(ctx.corr, "ticket.decision", { ticket: t.id, order: order?.id, returns, policy: P.id, decision: d });

    let result;
    if (d.outcome === "offer_replacement") {
      let r;
      try { r = await world.effect(`ht:${order.id}:${d.items[0].lineId}:replacement`, "payments_replacement", { order_id: order.id, line_id: d.items[0].lineId, reason: "Defective item, R3" }, ctx); }
      catch (e) { r = { error: e.message }; }
      const oos = /out.of.stock|unavailable|no stock|insufficient/i.test(JSON.stringify(r ?? "")) || r?.in_stock === false || r?.ok === false;
      if (oos) {
        d = decide({ now: openedAt, order, returnsLast90: returns, ex: exP, replacementUnavailable: true }, P);
        trace(ctx.corr, "ticket.replacement_out_of_stock", { decision: d });
      } else {
        if (world.has("payments_label")) await world.effect(`ht:${order.id}:${d.items[0].lineId}:label`, "payments_label", { order_id: order.id, line_id: d.items[0].lineId, free: true }, ctx).catch(() => {});
        await reply(t.id, `We're sorry your item arrived faulty. We are sending you a replacement, and your return label is free. If you would rather have a refund instead, just reply to this message.\n\nThis follows our returns policy: ${cite(d.rules)}.`, ctx, "replacement");
        await setStatus(t.id, "solved", ctx);
        result = { status: "handled", summary: `Replacement sent with a free label (${d.rules.join(", ")}).` };
      }
    }
    if (!result) result = await act(d, t, order, ctx);
    db.prepare("INSERT OR REPLACE INTO tickets(ticket_key,ticket_id,outcome,result,created) VALUES(?,?,?,?,?)").run(tkey, t.id, d.outcome, JSON.stringify(result), now());
    return result;
  }

  async function act(d, t, order, ctx) {
    const R = d.rules.join(", ");
    switch (d.outcome) {
      case "ask_identification":
        await reply(t.id, "Thanks for getting in touch. So we can find your order, please reply with your order number or the email address the order was placed with.\n\nThis follows our returns policy: R9 (identification).", ctx, "ask-id");
        await setStatus(t.id, "waiting_on_customer", ctx);
        return { status: "handled", summary: "Asked for the order number or order email (R9). No other action." };
      case "handoff":
        await note(t.id, `Handed to a person under R11: ${d.why}. No refund decision was made by the software.`, ctx, "handoff");
        await reply(t.id, "Thank you for letting us know. A member of our team will look at this personally and get back to you.", ctx, "handoff");
        await setStatus(t.id, "with_person", ctx);
        return { status: "handled", summary: `Handed to a person: ${d.why} (${R || "no rule matched"}).` };
      case "decline": {
        const why = d.rules.includes("R4") ? "this item was sold as final sale, so it cannot be returned unless it is defective"
          : d.why?.includes("used") ? "returns must be unused and in their original condition unless the item is defective"
          : d.why?.includes("nothing left") ? "this item has already been refunded in full"
          : `the return is outside our return windows (${d.why})`;
        await reply(t.id, `Thank you for your message. We're sorry, but we can't accept this return: ${why}.\n\nThis follows our returns policy: ${cite(d.rules)}.`, ctx, "decline");
        await setStatus(t.id, "solved", ctx);
        return { status: "handled", summary: `Declined: ${why} (${R}).` };
      }
      case "offer_credit_or_exchange":
        await reply(t.id, `Your item was delivered ${d.day} days ago, which is past our full-refund window, so we can't refund it to your card. We can offer ${money(d.creditCents)} in store credit (after the $8 return label fee) or an exchange. Please reply to let us know which you prefer.\n\nThis follows our returns policy: ${cite(d.rules)}.`, ctx, `offer:${d.creditCents}`);
        await setStatus(t.id, "waiting_on_customer", ctx);
        return { status: "handled", summary: `Offered ${money(d.creditCents)} store credit or an exchange (${R}); waiting on the customer.` };
      case "refund": case "credit": case "exchange": {
        const plan = planOf(d, t, order);
        if (d.needsApproval) return requestApproval(plan, t, ctx);
        await finish(plan, ctx);
        return { status: "handled", summary: `${d.outcome} of ${money(d.amountCents)} done (${R}); ticket solved.` };
      }
      default:
        await note(t.id, `Software could not decide (${d.outcome}); passing to a person.`, ctx, "unknown");
        await setStatus(t.id, "with_person", ctx);
        return { status: "handled", summary: `Passed to a person (${d.outcome}).` };
    }
  }

  async function requestApproval(plan, t, ctx) {
    const bkey = `ht:${plan.orderId}:${plan.lines.map(l => l.lineId + (l.partId ? "." + l.partId : "")).join("+")}:${plan.outcome}`;
    const existing = db.prepare("SELECT approval_id,state FROM approvals WHERE business_key=?").get(bkey);
    if (existing) return { status: "deferred", summary: `Approval ${existing.approval_id} already requested for this return (${existing.state}).` };
    const summary = `${plan.outcome === "credit" ? "Store credit" : "Refund"} of ${money(plan.amountCents)} for ticket ${t.id}, order ${plan.orderId} (${plan.rules.join(", ")}). Above the approval limit.`;
    const subject = String(t.id).slice(0, 200); // the tool's subject is a ticket or an order id
    const r = await world.effect(`${bkey}:approval`, "teamchat_request_approval", { channel: approvalChannel, subject, amount: plan.amountCents, reason: summary, ticket_id: t.id, order_id: plan.orderId }, ctx);
    const approvalId = String(r?.approval_id ?? r?.id ?? r?.approval?.id ?? "");
    db.prepare("INSERT OR IGNORE INTO approvals(approval_id,business_key,ticket_id,product_id,plan,state,created) VALUES(?,?,?,?,?,?,?)").run(approvalId, bkey, t.id, productId, JSON.stringify(plan), "pending", now());
    await note(t.id, `Waiting for approval ${approvalId} in ${approvalChannel}: ${summary}`, ctx, "approval");
    const early = kvGet(`early-approval:${approvalId}`);
    if (early) { trace(ctx.corr, "approval.early_pickup", { approvalId }); onApproval(early, ctx).catch(e => trace(ctx.corr, "approval.error", { error: e.message })); }
    return { status: "deferred", summary: `Approval ${approvalId} requested in ${approvalChannel} for ${money(plan.amountCents)} (${plan.rules.join(", ")}).` };
  }

  async function onApproval(data, ctx) {
    const id = String(data.approval_id ?? data.id ?? "");
    let row = db.prepare("SELECT * FROM approvals WHERE approval_id=?").get(id);
    if (!row) {
      // The decision can beat our own record of the request: keep it, and the requester picks it up.
      kvSet(`early-approval:${id}`, data);
      trace(ctx.corr, "approval.early", { id });
      return;
    }
    // Claim the transition atomically: only one handler moves pending -> decided.
    const claimed = db.prepare("UPDATE approvals SET state=? WHERE approval_id=? AND state='pending'").run(`deciding:${data.decision}`, id);
    if (!claimed.changes) { trace(ctx.corr, "approval.duplicate", { id, state: row.state }); return; }
    const plan = JSON.parse(row.plan);
    try {
      if (String(data.decision).toLowerCase() === "approved") {
        await finish(plan, ctx);
        db.prepare("UPDATE approvals SET state='done' WHERE approval_id=?").run(id);
      } else {
        await note(plan.ticketId, `Approval ${id} was rejected by ${data.by ?? "finance"}. No money moved. Passing to a person.`, ctx, `rejected:${id}`);
        await setStatus(plan.ticketId, "with_person", ctx);
        db.prepare("UPDATE approvals SET state='rejected' WHERE approval_id=?").run(id);
      }
    } catch (e) {
      db.prepare("UPDATE approvals SET state='pending' WHERE approval_id=?").run(id); // let a retry try again; effects are keyed
      throw e;
    }
  }

  return {
    version, productId,
    async health() { await world.tools(); return { ok: true, version, tools: Object.keys(world.mcp.tools ?? {}).length }; },
    async deliver(delivery, ctx) {
      if (/^ticket\./.test(delivery.kind) || delivery.payload?.ticket_id || delivery.payload?.ticket) return handleTicket(delivery, ctx);
      trace(ctx.corr, "delivery.unknown_kind", { kind: delivery.kind, payload: delivery.payload });
      return { status: "handled", summary: `No action for ${delivery.kind}.` };
    },
    async webhook(type, data, ctx) {
      if (type === "approval.decided") return onApproval(data, ctx);
      trace(ctx.corr, "webhook.recorded", { type, data });
    }
  };
}

/** Pre-flight: every call this app makes, with sample values, checked against the world's real input schemas
 *  before release. A required field we cannot fill is reported (idempotency keys are filled automatically). */
export const APP_CALLS = [
  ["helpdesk_get_ticket", { ticket_id: "T" }],
  ["helpdesk_reply", { ticket_id: "T", text: "x", idempotency_key: "k" }],
  ["helpdesk_note", { ticket_id: "T", text: "x", idempotency_key: "k" }],
  ["helpdesk_set_status", { ticket_id: "T", status: "solved", idempotency_key: "k" }],
  ["helpdesk_customer_returns", { customer: "c", days: 90 }],
  ["payments_get_order", { order_id: "O" }],
  ["payments_find_orders", { query: "a@b.c" }],
  ["payments_refund", { order_id: "O", line_id: "L1", amount: 100, reason: "r", idempotency_key: "k" }],
  ["payments_credit", { order_id: "O", line_id: "L1", customer: "c", amount: 100, reason: "r", idempotency_key: "k" }],
  ["payments_exchange", { order_id: "O", line_id: "L1", sku: "s", reason: "r", idempotency_key: "k" }],
  ["payments_replacement", { order_id: "O", line_id: "L1", reason: "r", idempotency_key: "k" }],
  ["payments_label", { order_id: "O", line_id: "L1", free: true, idempotency_key: "k" }],
  ["teamchat_request_approval", { channel: "c", subject: "T", amount: 100, reason: "r", idempotency_key: "k" }]
];
export async function preflight(tools, mapArgsFn) {
  const problems = [];
  for (const [name, values] of APP_CALLS) {
    const t = tools[name];
    if (!t) { problems.push(`${name}: not offered by this world`); continue; }
    const args = mapArgsFn(t, values);
    const req = (t.inputSchema?.required ?? []).filter(p => !/idempotency/i.test(p));
    const missing = req.filter(p => args[p] === undefined);
    if (missing.length) problems.push(`${name}: cannot fill required ${missing.join(", ")}`);
    for (const [p, s] of Object.entries(t.inputSchema?.properties ?? {})) {
      if (args[p] === undefined) continue;
      if (s.type === "integer" && !Number.isInteger(args[p])) problems.push(`${name}.${p}: integer expected`);
      if (s.enum && !s.enum.includes(args[p])) problems.push(`${name}.${p}: ${args[p]} not in ${s.enum.join("/")}`);
    }
  }
  return problems;
}
