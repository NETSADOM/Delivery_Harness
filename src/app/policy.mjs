// Halden Trail returns policy as plain code. Pure: no I/O, no clock, no model.
// All money is integer cents. Days count from the delivery date (day 0), on UTC calendar dates.

export const POLICY_V1 = Object.freeze({
  id: "returns-v1",
  fullWindowDays: 30,          // R1
  holiday: null,               // change order: { from: "MM-DD", to: "MM-DD", days: 45 }
  lateWindowEndDay: 60,        // R2
  defectCoverDays: 365,        // R3
  labelFeeCents: 800,          // R5
  incompleteDeductPct: 15,     // R7
  approvalLimitCents: 25000,   // R10: strictly above waits for approval
  creditBonusPct: 0,           // change order: bonus on late-return store credit, after label fee
  bonusExemptFromCap: true,    // default (matches the brief's worked $167.20); confirm with finance
  handoffReturnsOver: 3,       // R11: more than 3 returns in 90 days
  giftDefectAsCredit: true,    // default: R8 wins over R3's refund for a gift recipient
  approvalAppliesToCredit: true // R10 says "refund or credit"
});

const DAY = 86400000;
// A timestamp's own calendar date (its written date part), so "2026-12-14T22:00:00-05:00" is Dec 14.
const calDate = s => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(s.slice(0, 10) + "T00:00:00Z") : new Date(s));
export function dayIndex(deliveredAt, now) {
  const d = calDate(deliveredAt), n = calDate(now);
  const a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const b = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
  return Math.floor((b - a) / DAY);
}

function inHoliday(deliveredAt, holiday) {
  if (!holiday) return false;
  const d = new Date(deliveredAt);
  const md = `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  return holiday.from <= holiday.to ? md >= holiday.from && md <= holiday.to : md >= holiday.from || md <= holiday.to;
}

/** Pick the policy in force for a ticket: the latest whose effectiveFrom <= ticket opened time. */
export function policyFor(history, openedAt) {
  let chosen = history[0];
  for (const p of history) if (!p.effectiveFrom || new Date(p.effectiveFrom) <= new Date(openedAt)) chosen = p;
  return chosen;
}

const HALDEN_ERROR = new Set(["defective", "damaged", "wrong_item"]);
const pct = (cents, p) => Math.round((cents * p) / 100);

/** Value of one returned unit of a line (R12 for kit parts), before deductions. */
export function itemValueCents(line, partId) {
  if (!partId || !line.kitParts?.length) return line.paidCents;
  const part = line.kitParts.find(p => p.id === partId);
  if (!part) return line.paidCents;
  const sum = line.kitParts.reduce((s, p) => s + p.listCents, 0);
  return Math.round((line.paidCents * part.listCents) / sum);
}

/**
 * facts: { now, order|null, returnsLast90, ex (extraction), replacementUnavailable }
 * order: { id, deliveredAt, shippingCents, gift, openDispute, lines:[{id,name,paidCents,finalSale,refundedCents,kitParts}] }
 * ex: { reason, condition, missingParts, safety, legal, wants, items:[{lineId, partId}], declinedReplacement, choice }
 */
export function decide(facts, P) {
  const { order, ex } = facts;
  const rules = [];
  const out = (outcome, extra = {}) => ({ outcome, rules: [...new Set(rules)], policy: P.id, ...extra });

  // R9 identification first: nothing else happens without a matching order.
  if (!order) { rules.push("R9"); return out("ask_identification"); }

  // R11 hand to a person, before any money rule.
  const handoff = [];
  if (ex.safety) handoff.push("injury or safety incident");
  if (ex.legal) handoff.push("legal threat");
  if (order.openDispute) handoff.push("open payment dispute");
  if ((facts.returnsLast90 ?? 0) > P.handoffReturnsOver) handoff.push(`${facts.returnsLast90} returns in the last 90 days`);
  if (handoff.length) { rules.push("R11"); return out("handoff", { why: handoff.join("; ") }); }

  const items = ex.items?.length ? ex.items : order.lines.length === 1 ? [{ lineId: order.lines[0].id }] : [];
  if (!items.length) return out("handoff", { why: "cannot tell which item is being returned" });
  const picked = items.map(i => ({ ...i, line: order.lines.find(l => l.id === i.lineId) })).filter(i => i.line);
  if (!picked.length) return out("handoff", { why: "returned item not on the order" });

  const day = dayIndex(order.deliveredAt, facts.now);
  const haldenError = HALDEN_ERROR.has(ex.reason);
  const defect = ex.reason === "defective" || ex.reason === "damaged";

  // R4 final sale: no return unless defective (Halden's own error also allowed).
  if (picked.some(i => i.line.finalSale) && !haldenError) { rules.push("R4"); return out("decline", { why: "final sale", day }); }

  let mode; // refund | late | none
  if (haldenError) {
    rules.push(defect ? "R3" : "R5");
    if (day > P.defectCoverDays) { return out("decline", { why: "outside the 1-year defect cover", day }); }
    if (defect && !ex.declinedReplacement && !facts.replacementUnavailable) {
      rules.push("R5");
      return out("offer_replacement", { day, items: picked.map(i => ({ lineId: i.line.id, partId: i.partId ?? null })) });
    }
    mode = "refund";
  } else {
    if (ex.condition === "used") { rules.push("R1"); return out("decline", { why: "item has been used and is not defective", day }); }
    const full = inHoliday(order.deliveredAt, P.holiday) ? P.holiday.days : P.fullWindowDays;
    if (day <= full) { rules.push("R1"); mode = "refund"; }
    else if (day <= P.lateWindowEndDay) { rules.push("R2"); mode = "late"; }
    else { rules.push("R2"); return out("decline", { why: `day ${day} is past the ${P.lateWindowEndDay}-day limit`, day }); }
  }

  // Amount: item value (R12) less R7, then R5 label fee once per return, then R6 cap.
  let itemsCents = 0, capCents = 0;
  const lines = [];
  for (const i of picked) {
    let v = itemValueCents(i.line, i.partId);
    if (i.partId) rules.push("R12");
    if (ex.missingParts && !haldenError) { v -= pct(v, P.incompleteDeductPct); rules.push("R7"); }
    const remaining = Math.max(0, i.line.paidCents - (i.line.refundedCents ?? 0));
    lines.push({ lineId: i.line.id, partId: i.partId ?? null, cents: Math.min(v, remaining) });
    itemsCents += Math.min(v, remaining);
    capCents += remaining;
    if (v > remaining) rules.push("R6");
  }
  rules.push("R5");
  let shippingCents = 0, labelFeeCents = 0;
  if (haldenError) shippingCents = order.shippingCents ?? 0;
  else labelFeeCents = Math.min(P.labelFeeCents, itemsCents);
  let amount = itemsCents - labelFeeCents;
  if (amount <= 0 && !shippingCents) return out("decline", { why: "nothing left to refund on these items", day });

  const gift = !!order.gift;
  let kind; // refund | credit | exchange | offer
  if (mode === "late") {
    let credit = amount;
    if (P.creditBonusPct) { credit = amount + pct(amount, P.creditBonusPct); if (!P.bonusExemptFromCap) credit = Math.min(credit, capCents); }
    if (gift) rules.push("R8");
    if (ex.choice === "exchange") kind = "exchange";
    else if (ex.choice === "credit" || ex.wants === "credit") kind = "credit";
    else return out("offer_credit_or_exchange", { day, creditCents: credit, lines });
    amount = kind === "credit" ? credit : amount;
  } else if (gift && (P.giftDefectAsCredit || !haldenError)) {
    rules.push("R8"); kind = "credit";
  } else if (ex.wants === "exchange" || ex.choice === "exchange") {
    kind = "exchange";
  } else if (ex.wants === "credit" || ex.choice === "credit") {
    kind = "credit";
  } else kind = "refund";

  const total = amount + shippingCents;
  const needsApproval = kind !== "exchange" && total > P.approvalLimitCents && (kind === "refund" || P.approvalAppliesToCredit);
  if (needsApproval) rules.push("R10");
  return out(kind, { day, amountCents: total, itemsCents: amount, shippingCents, labelFeeCents, lines, needsApproval, haldenError });
}

export const money = c => `$${(c / 100).toFixed(2)}`;
