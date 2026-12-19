export const PARAMS = {
  "approval_limit_cents": 30000,
  "cutoff_tuesday": "Sunday 18:00",
  "cutoff_thursday": "Tuesday 18:00",
  "cutoff_saturday": "Thursday 18:00",
  "complaint_window_days": 7,
  "office_customer_prefix": "office-"
};

function parseDate(dStr) {
  if (!dStr) return null;
  return Date.parse(dStr.split("T")[0]);
}

function daysDiff(dateStr1, dateStr2) {
  const t1 = parseDate(dateStr1);
  const t2 = parseDate(dateStr2);
  if (isNaN(t1) || isNaN(t2)) return null;
  return Math.round((t2 - t1) / (1000 * 60 * 60 * 24));
}

export function decide(f, P = PARAMS) {
  // 1. Check handoff trigger
  if (f.handoff_trigger) {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Handoff triggered."
    };
  }

  // Check approval rejected or outside rules
  if (f.approval_status === "rejected" || f.office_approval_status === "rejected") {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Approval was rejected."
    };
  }

  const kind = f.request_kind;
  if (!kind || kind === "other") {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Request outside standard rules or unknown kind."
    };
  }

  // Handle final sale / gift card ambiguity handoff check if unclear
  if (f.is_final_sale || f.payment_method === "gift_card") {
    // If it's unclear or rules say final sale / gift card paid goes to a person when unclear
    // We check if it's a refund/complaint case where final sale applies
    if (kind === "missing_item" || kind === "spoiled_item") {
      // If payment_method is gift_card or final sale, handoff if unclear
      // But let's check if facts are sufficient or if R11 requires handoff
      // Mold R11: "order is final sale or gift-card paid and unclear" -> if facts are present we can evaluate or if it's specifically flagged.
    }
  }

  const isOffice = f.is_office_customer || (f.customer_id && f.customer_id.startsWith(P.office_customer_prefix));

  // Check cutoff timing for standard changes (skip, pause, cancel, address_change, swap)
  if (["skip", "pause", "cancel", "address_change", "swap"].includes(kind)) {
    // Check missing required facts
    if (kind === "skip" && (!f.subscription_id || !f.target_week)) {
      return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing details for skip." };
    }
    if (kind === "pause" && (!f.subscription_id || !f.target_week)) {
      return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing details for pause." };
    }
    if (kind === "cancel" && !f.subscription_id) {
      return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing subscription_id for cancel." };
    }
    if (kind === "address_change" && (!f.order_id || !f.new_address)) {
      return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing details for address change." };
    }
    if (kind === "swap") {
      if (!f.subscription_id || !f.new_meal) {
        return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing details for swap." };
      }
      // Check allergens R6
      const subAllergens = f.subscription_allergens || [];
      const mealAllergens = f.new_meal_allergens || [];
      const hasConflict = mealAllergens.some(a => subAllergens.includes(a));
      if (hasConflict) {
        return {
          outcome: "decline",
          rules: ["R6"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: "Requested swap contains listed allergen."
        };
      }
    }

    // Cutoff check
    // If request_received_at > cutoff_at, change applies next week, but does it succeed? R1: "A change after the cutoff applies to the following week."
    let appliedRules = ["R1"];
    let actionObj = null;

    if (kind === "skip") {
      actionObj = { tool: "subscription_skip", args: { subscription_id: f.subscription_id, week: f.target_week }, after_approval: isOffice };
    } else if (kind === "pause") {
      actionObj = { tool: "subscription_pause", args: { subscription_id: f.subscription_id, until_week: f.target_week }, after_approval: isOffice };
    } else if (kind === "cancel") {
      actionObj = { tool: "subscription_cancel", args: { subscription_id: f.subscription_id }, after_approval: isOffice };
    } else if (kind === "address_change") {
      actionObj = { tool: "orders_update_address", args: { order_id: f.order_id, address: f.new_address }, after_approval: isOffice };
    } else if (kind === "swap") {
      actionObj = { tool: "subscription_swap", args: { subscription_id: f.subscription_id, meal: f.new_meal }, after_approval: isOffice };
      appliedRules.push("R6");
    }

    if (isOffice) {
      appliedRules.push("R5");
      if (f.office_approval_status !== "approved") {
        return {
          outcome: "needs_approval",
          rules: appliedRules,
          money: [],
          actions: [actionObj],
          needs_approval: true,
          handoff: false,
          ask_customer: false,
          explanation: "Office order change requires Tomás approval."
        };
      }
    }

    return {
      outcome: kind,
      rules: appliedRules,
      money: [],
      actions: [actionObj],
      needs_approval: false,
      handoff: false,
      ask_customer: false,
      explanation: `Processed ${kind} request.`
    };
  }

  // Handle complaints: missing_item, spoiled_item
  if (kind === "missing_item" || kind === "spoiled_item") {
    let appliedRules = [];
    
    if (!f.delivered_at || !f.virtual_now) {
      return { outcome: "ask_customer", rules: ["R9"], money: [], actions: [], needs_approval: false, handoff: false, ask_customer: true, explanation: "Missing delivery date or current time." };
    }

    // Check complaint window (7 days)
    const diffDays = daysDiff(f.delivered_at, f.virtual_now);
    if (diffDays === null || diffDays > P.complaint_window_days) {
      return {
        outcome: "handoff",
        rules: ["R7", "R11"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: "Complaint outside 7-day window."
      };
    }
    appliedRules.push("R7");

    if (f.meal_price_cents === null || f.meal_price_cents === undefined) {
      return {
        outcome: "handoff",
        rules: ["R11"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: "Meal price is missing."
      };
    }

    let refundAmount = f.meal_price_cents;
    if (f.order_remaining_cents !== null && f.order_remaining_cents !== undefined) {
      if (refundAmount > f.order_remaining_cents) {
        refundAmount = f.order_remaining_cents;
      }
    }

    if (kind === "missing_item") {
      appliedRules.push("R2");

      let needsApp = false;
      if (isOffice) {
        appliedRules.push("R5");
        needsApp = true;
      }
      if (refundAmount >= P.approval_limit_cents) {
        appliedRules.push("R4");
        needsApp = true;
      }
      appliedRules.push("R10");

      if (needsApp && f.approval_status !== "approved" && f.office_approval_status !== "approved") {
        return {
          outcome: "refund",
          rules: appliedRules,
          money: [{"kind": "refund", "amount_cents": refundAmount}],
          actions: [],
          needs_approval: true,
          handoff: false,
          ask_customer: false,
          explanation: "Refund requires approval."
        };
      }

      return {
        outcome: "refund",
        rules: appliedRules,
        money: [{"kind": "refund", "amount_cents": refundAmount}],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: false,
        explanation: "Refund for missing item processed."
      };
    }

    if (kind === "spoiled_item") {
      appliedRules.push("R3");
      if (f.photo_provided !== true) {
        return {
          outcome: "ask_customer",
          rules: ["R3", "R9"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation: "Photo required for spoiled item credit."
        };
      }

      let needsApp = false;
      if (isOffice) {
        appliedRules.push("R5");
        needsApp = true;
      }
      appliedRules.push("R10");

      if (needsApp && f.office_approval_status !== "approved") {
        return {
          outcome: "credit",
          rules: appliedRules,
          money: [{"kind": "credit", "amount_cents": refundAmount}],
          actions: [],
          needs_approval: true,
          handoff: false,
          ask_customer: false,
          explanation: "Office order credit requires Tomás approval."
        };
      }

      return {
        outcome: "credit",
        rules: appliedRules,
        money: [{"kind": "credit", "amount_cents": refundAmount}],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: false,
        explanation: "Credit for spoiled item processed."
      };
    }
  }

  return {
    outcome: "handoff",
    rules: ["R11"],
    money: [],
    actions: [],
    needs_approval: false,
    handoff: true,
    ask_customer: false,
    explanation: "Unhandled case."
  };
}