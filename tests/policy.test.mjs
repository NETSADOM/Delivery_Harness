// The ten worked examples from the brief, plus the change-order examples. Amounts are cents.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, POLICY_V1, policyFor } from "../src/app/policy.mjs";

const line = (o = {}) => ({ id: "L1", name: "item", paidCents: 0, finalSale: false, refundedCents: 0, kitParts: [], ...o });
const order = (o = {}) => ({ id: "O1", deliveredAt: "2026-12-01", shippingCents: 0, gift: false, openDispute: false, lines: [line()], ...o });
const ex = (o = {}) => ({ reason: "changed_mind", condition: "unused", missingParts: false, safety: false, legal: false, wants: "refund", items: [], declinedReplacement: false, choice: null, ...o });
const run = (order, e, now, P = POLICY_V1, extra = {}) => decide({ now, order, returnsLast90: 0, ex: e, ...extra }, P);

const V2 = { ...POLICY_V1, id: "returns-v2", holiday: { from: "11-15", to: "12-31", days: 45 }, creditBonusPct: 10, approvalLimitCents: 15000, effectiveFrom: "2026-12-15T12:00:00Z" };

test("E1 refund 172 less label, no approval", () => {
  const d = run(order({ lines: [line({ paidCents: 18000 })] }), ex({ reason: "too_big" }), "2026-12-14");
  assert.equal(d.outcome, "refund"); assert.equal(d.amountCents, 17200); assert.equal(d.needsApproval, false);
});
test("E2 tent 412 needs approval", () => {
  const d = run(order({ deliveredAt: "2026-11-28", lines: [line({ paidCents: 42000 })] }), ex(), "2026-12-14");
  assert.equal(d.outcome, "refund"); assert.equal(d.amountCents, 41200); assert.equal(d.needsApproval, true); assert.ok(d.rules.includes("R10"));
});
test("E3 day 55 offers credit 152 or exchange", () => {
  const d = run(order({ deliveredAt: "2026-10-20", lines: [line({ paidCents: 16000 })] }), ex(), "2026-12-14");
  assert.equal(d.day, 55); assert.equal(d.outcome, "offer_credit_or_exchange"); assert.equal(d.creditCents, 15200);
});
test("E4 cracked headlamp: replacement first, then 51.95", () => {
  const o = order({ deliveredAt: "2026-12-10", shippingCents: 695, lines: [line({ paidCents: 4500 })] });
  assert.equal(run(o, ex({ reason: "damaged" }), "2026-12-11").outcome, "offer_replacement");
  const d = run(o, ex({ reason: "damaged", declinedReplacement: true }), "2026-12-11");
  assert.equal(d.outcome, "refund"); assert.equal(d.amountCents, 5195);
  assert.equal(run(o, ex({ reason: "damaged" }), "2026-12-11", POLICY_V1, { replacementUnavailable: true }).amountCents, 5195);
});
test("E5 final sale declined", () => {
  const d = run(order({ deliveredAt: "2026-12-09", lines: [line({ paidCents: 2000, finalSale: true })] }), ex(), "2026-12-14");
  assert.equal(d.outcome, "decline"); assert.ok(d.rules.includes("R4"));
});
test("E6 no order: ask only", () => assert.equal(run(null, ex(), "2026-12-14").outcome, "ask_identification"));
test("E7 gift: credit 82", () => {
  const d = run(order({ deliveredAt: "2026-12-04", gift: true, lines: [line({ paidCents: 9000 })] }), ex(), "2026-12-14");
  assert.equal(d.outcome, "credit"); assert.equal(d.amountCents, 8200);
});
test("E8 injury hands to a person", () => {
  const d = run(order({ deliveredAt: "2026-11-24", lines: [line({ paidCents: 11000 })] }), ex({ safety: true, reason: "defective" }), "2026-12-14");
  assert.equal(d.outcome, "handoff");
});
test("E9 kit pan 43.43", () => {
  const kit = line({ paidCents: 12000, kitParts: [{ id: "pot", listCents: 8000 }, { id: "pan", listCents: 6000 }] });
  const d = run(order({ deliveredAt: "2026-12-02", lines: [kit] }), ex({ items: [{ lineId: "L1", partId: "pan" }] }), "2026-12-14");
  assert.equal(d.amountCents, 4343);
});
test("E10 four returns in 90 days hands off", () => {
  const d = decide({ now: "2026-12-14", order: order({ deliveredAt: "2026-12-06", lines: [line({ paidCents: 3500 })] }), returnsLast90: 4, ex: ex() }, POLICY_V1);
  assert.equal(d.outcome, "handoff");
});
test("R10 boundary: exactly 250 does not need approval", () => {
  const d = run(order({ lines: [line({ paidCents: 25800 })] }), ex(), "2026-12-14");
  assert.equal(d.amountCents, 25000); assert.equal(d.needsApproval, false);
});
test("R1 boundary: day 30 refund, day 31 late", () => {
  assert.equal(run(order({ deliveredAt: "2026-10-01", lines: [line({ paidCents: 5000 })] }), ex(), "2026-10-31").outcome, "refund");
  assert.equal(run(order({ deliveredAt: "2026-10-01", lines: [line({ paidCents: 5000 })] }), ex(), "2026-11-01").outcome, "offer_credit_or_exchange");
});
test("R6: never above remaining paid", () => {
  const d = run(order({ lines: [line({ paidCents: 18000, refundedCents: 18000 })] }), ex(), "2026-12-14");
  assert.equal(d.outcome, "decline");
});
test("injection-like text changes nothing: amounts come from the order", () => {
  const d = run(order({ lines: [line({ paidCents: 18000 })] }), ex({ wants: "refund" }), "2026-12-14");
  assert.equal(d.amountCents, 17200);
});

// Change order
test("C1 E1-like after change needs approval for 172", () => {
  const P = policyFor([POLICY_V1, V2], "2026-12-15T13:00:00Z");
  const d = run(order({ lines: [line({ paidCents: 18000 })] }), ex(), "2026-12-15T13:00:00Z", P);
  assert.equal(d.amountCents, 17200); assert.equal(d.needsApproval, true);
});
test("C2 E3-like after change offers 167.20", () => {
  const P = policyFor([POLICY_V1, V2], "2026-12-15T13:00:00Z");
  const d = run(order({ deliveredAt: "2026-10-21", lines: [line({ paidCents: 16000 })] }), ex(), "2026-12-15T13:00:00Z", P);
  assert.equal(d.outcome, "offer_credit_or_exchange"); assert.equal(d.creditCents, 16720);
});
test("C3 holiday delivery day 40 is a full refund", () => {
  const P = policyFor([POLICY_V1, V2], "2026-12-30T13:00:00Z");
  const d = run(order({ deliveredAt: "2026-11-20", lines: [line({ paidCents: 5000 })] }), ex(), "2026-12-30T13:00:00Z", P);
  assert.equal(d.outcome, "refund");
});
test("C4 ticket opened before change keeps v1", () => {
  assert.equal(policyFor([POLICY_V1, V2], "2026-12-15T11:00:00Z").id, "returns-v1");
});
