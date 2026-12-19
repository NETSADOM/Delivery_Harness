export const PARAMS = {
  "approval_limit_cents": 30000,
  "cutoff_tuesday": "Sunday 18:00",
  "cutoff_thursday": "Tuesday 18:00",
  "cutoff_saturday": "Thursday 18:00",
  "complaint_window_days": 7,
  "office_customer_prefix": "office-"
};

export function decide(f, P = PARAMS) {
  if (f.handoff_trigger) {
    return { "outcome": "handoff", "rules": ["R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Handoff triggered by rule R11." };
  }

  const rules = [];
  const money = [];
  const actions = [];
  let outcome = "decline";
  let needs_approval = false;
  let handoff = false;
  let ask_customer = false;

  // R5: Office customer check
  const is_office = f.customer_id && f.customer_id.startsWith(P.office_customer_prefix);
  if (is_office) {
    rules.push("R5");
    if (f.office_approval_status === "rejected") {
      return { "outcome": "handoff", "rules": ["R5", "R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Office approval rejected." };
    }
    if (f.office_approval_status !== "approved") {
      needs_approval = true;
    }
  }

  // R11: Final sale / Gift card paid and unclear
  if ((f.is_final_sale || f.payment_method === "gift_card") && f.request_kind !== "missing_item" && f.request_kind !== "spoiled_item") {
    return { "outcome": "handoff", "rules": ["R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Final sale or gift card paid order requires manual review." };
  }

  // Handle Request Kinds
  if (["skip", "pause", "cancel", "address_change", "swap"].includes(f.request_kind)) {
    rules.push("R1");
    
    // Check for missing info (R9)
    if (!f.subscription_id || (f.request_kind === "address_change" && !f.new_address) || (f.request_kind === "swap" && !f.new_meal) || (f.request_kind === "pause" && !f.target_week) || (f.request_kind === "skip" && !f.target_week)) {
      return { "outcome": "ask_customer", "rules": ["R9"], "money": [], "actions": [], "needs_approval": false, "handoff": false, "ask_customer": true, "explanation": "Missing required details for the request." };
    }

    // R1: Cutoff check
    const cutoff_passed = f.cutoff_at && f.virtual_now > f.cutoff_at;
    if (cutoff_passed) {
      // Rule says: "A change after the cutoff applies to the following week."
      // The app handles the "following week" logic; we decline the "current week" action if it's past cutoff.
      return { "outcome": "decline", "rules": ["R1"], "money": [], "actions": [], "needs_approval": false, "handoff": false, "ask_customer": false, "explanation": "Cutoff for the current week has passed." };
    }

    if (f.request_kind === "skip") {
      outcome = "skip";
      actions.push({ "tool": "subscription_skip", "args": { "subscription_id": f.subscription_id, "week": f.target_week }, "after_approval": true });
    } else if (f.request_kind === "pause") {
      outcome = "pause";
      actions.push({ "tool": "subscription_pause", "args": { "subscription_id": f.subscription_id, "until_week": f.target_week }, "after_approval": true });
    } else if (f.request_kind === "cancel") {
      outcome = "cancel";
      actions.push({ "tool": "subscription_cancel", "args": { "subscription_id": f.subscription_id }, "after_approval": true });
    } else if (f.request_kind === "address_change") {
      if (!f.order_id) return { "outcome": "ask_customer", "rules": ["R9"], "money": [], "actions": [], "needs_approval": false, "handoff": false, "ask_customer": true, "explanation": "Order ID missing." };
      outcome = "address_change";
      actions.push({ "tool": "orders_update_address", "args": { "order_id": f.order_id, "address": f.new_address }, "after_approval": true });
    } else if (f.request_kind === "swap") {
      rules.push("R6");
      const allergens = f.subscription_allergens || [];
      const meal_allergens = f.new_meal_allergens || [];
      const has_allergen = meal_allergens.some(a => allergens.includes(a));
      if (has_allergen) {
        return { "outcome": "decline", "rules": ["R6"], "money": [], "actions": [], "needs_approval": false, "handoff": false, "ask_customer": false, "explanation": "Requested meal contains customer allergens." };
      }
      outcome = "swap";
      actions.push({ "tool": "subscription_swap", "args": { "subscription_id": f.subscription_id, "meal": f.new_meal }, "after_approval": true });
    }

  } else if (f.request_kind === "missing_item" || f.request_kind === "spoiled_item") {
    // R7: Complaint window
    if (f.delivered_at && f.virtual_now) {
      const d1 = Date.parse(f.delivered_at.split('T')[0]);
      const d2 = Date.parse(f.virtual_now.split('T')[0]);
      const diffDays = (d2 - d1) / (1000 * 60 * 60 * 24);
      if (diffDays > P.complaint_window_days) {
        return { "outcome": "handoff", "rules": ["R7", "R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Complaint outside the 7-day window." };
      }
      rules.push("R7");
    }

    if (f.meal_price_cents === null || f.meal_price_cents === undefined) {
      return { "outcome": "handoff", "rules": ["R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Meal price unknown." };
    }

    // R10: Refund limit check
    if (f.order_remaining_cents !== null && f.meal_price_cents > f.order_remaining_cents) {
      return { "outcome": "handoff", "rules": ["R10", "R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Refund exceeds remaining order amount." };
    }

    if (f.request_kind === "missing_item") {
      rules.push("R2");
      outcome = "refund";
      money.push({ "kind": "refund", "amount_cents": f.meal_price_cents });
    } else {
      rules.push("R3");
      if (!f.photo_provided) {
        return { "outcome": "ask_customer", "rules": ["R3", "R9"], "money": [], "actions": [], "needs_approval": false, "handoff": false, "ask_customer": true, "explanation": "Photo required for spoiled items." };
      }
      outcome = "credit";
      money.push({ "kind": "credit", "amount_cents": f.meal_price_cents });
    }

    // R4: Approval limit for refunds
    if (outcome === "refund" && f.meal_price_cents >= P.approval_limit_cents) {
      rules.push("R4");
      if (f.approval_status === "rejected") {
        return { "outcome": "handoff", "rules": ["R4", "R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Refund approval rejected." };
      }
      if (f.approval_status !== "approved") {
        needs_approval = true;
      }
    }
  } else {
    return { "outcome": "handoff", "rules": ["R11"], "money": [], "actions": [], "needs_approval": false, "handoff": true, "ask_customer": false, "explanation": "Request kind not handled by automated rules." };
  }

  return {
    "outcome": outcome,
    "rules": [...new Set(rules)],
    "money": money,
    "actions": actions,
    "needs_approval": needs_approval,
    "handoff": handoff,
    "ask_customer": ask_customer,
    "explanation": `Processed ${f.request_kind} request.`
  };
}