export const PARAMS = {
  approval_limit_cents: 30000,
  cutoff_tuesday: "Sunday 18:00",
  cutoff_thursday: "Tuesday 18:00",
  cutoff_saturday: "Thursday 18:00",
  complaint_window_days: 7,
  office_customer_prefix: "office-"
};

export function decide(f, P = PARAMS) {
  // Immediate handoff if triggered
  if (f.handoff_trigger) {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Handoff trigger activated (R11)"
    };
  }

  const kind = f.request_kind;
  const rules = [];
  const money = [];
  const actions = [];
  let needsApproval = false;
  let handoff = false;
  let askCustomer = false;
  let explanation = "";

  // R9: Check for missing required information based on request kind
  if (kind === "skip" || kind === "pause") {
    if (!f.subscription_id || !f.target_week) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription_id or target_week (R9)"
      };
    }
  } else if (kind === "cancel") {
    if (!f.subscription_id) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription_id (R9)"
      };
    }
  } else if (kind === "address_change") {
    if (!f.order_id || !f.new_address) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing order_id or new_address (R9)"
      };
    }
  } else if (kind === "swap") {
    if (!f.subscription_id || !f.new_meal) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription_id or new_meal (R9)"
      };
    }
  } else if (kind === "missing_item" || kind === "spoiled_item") {
    if (!f.order_id) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing order_id (R9)"
      };
    }
  }

  // R7: Check complaint window for missing/spoiled items
  if (kind === "missing_item" || kind === "spoiled_item") {
    if (!f.delivered_at) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing delivered_at (R9)"
      };
    }

    const deliveredDate = new Date(f.delivered_at.split('T')[0] + 'T00:00:00Z');
    const nowDate = new Date(f.virtual_now.split('T')[0] + 'T00:00:00Z');
    const daysDiff = Math.floor((nowDate - deliveredDate) / (1000 * 60 * 60 * 24));

    if (daysDiff > P.complaint_window_days) {
      rules.push("R7");
      return {
        outcome: "handoff",
        rules: ["R7", "R11"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: "Complaint outside 7-day window (R7, R11)"
      };
    }
  }

  // R6: Check allergens for swap requests
  if (kind === "swap") {
    if (f.subscription_allergens && f.new_meal_allergens) {
      const hasAllergenConflict = f.new_meal_allergens.some(
        allergen => f.subscription_allergens.includes(allergen)
      );
      if (hasAllergenConflict) {
        rules.push("R6");
        return {
          outcome: "decline",
          rules: ["R6"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: "Swap would add allergen (R6)"
        };
      }
    }
  }

  // R3: Spoiled items require photo
  if (kind === "spoiled_item") {
    if (!f.photo_provided) {
      rules.push("R3");
      return {
        outcome: "ask_customer",
        rules: ["R3"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Spoiled item requires photo (R3)"
      };
    }
  }

  // R10: Check refund doesn't exceed remaining amount
  if (kind === "missing_item" || kind === "spoiled_item") {
    if (f.meal_price_cents !== null && f.order_remaining_cents !== null) {
      if (f.meal_price_cents > f.order_remaining_cents) {
        rules.push("R10");
        return {
          outcome: "handoff",
          rules: ["R10", "R11"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: "Refund would exceed remaining amount (R10, R11)"
        };
      }
    }
  }

  // R11: Check for final sale or gift card payment
  if (kind === "missing_item" || kind === "spoiled_item") {
    if (f.is_final_sale === true || f.payment_method === "gift_card") {
      rules.push("R11");
      return {
        outcome: "handoff",
        rules: ["R11"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: "Final sale or gift card payment (R11)"
      };
    }
  }

  // R5: Office customer approval check
  if (f.is_office_customer) {
    rules.push("R5");
    if (f.office_approval_status === "rejected") {
      return {
        outcome: "handoff",
        rules: ["R5", "R11"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: "Office approval rejected (R5, R11)"
      };
    }
    if (f.office_approval_status !== "approved") {
      needsApproval = true;
    }
  }

  // R4: Large refund approval check
  if (kind === "missing_item" || kind === "spoiled_item") {
    if (f.meal_price_cents !== null && f.meal_price_cents >= P.approval_limit_cents) {
      rules.push("R4");
      if (f.approval_status === "rejected") {
        return {
          outcome: "handoff",
          rules: ["R4", "R11"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: "Approval rejected (R4, R11)"
        };
      }
      if (f.approval_status !== "approved") {
        needsApproval = true;
      }
    }
  }

  // Process the request based on kind
  if (kind === "skip") {
    rules.push("R1");
    actions.push({
      tool: "subscription_skip",
      args: {
        subscription_id: f.subscription_id,
        week: f.target_week
      },
      after_approval: needsApproval
    });
    explanation = "Skip request processed (R1)";
  } else if (kind === "pause") {
    rules.push("R1");
    actions.push({
      tool: "subscription_pause",
      args: {
        subscription_id: f.subscription_id,
        until_week: f.target_week
      },
      after_approval: needsApproval
    });
    explanation = "Pause request processed (R1)";
  } else if (kind === "cancel") {
    rules.push("R1");
    actions.push({
      tool: "subscription_cancel",
      args: {
        subscription_id: f.subscription_id
      },
      after_approval: needsApproval
    });
    explanation = "Cancel request processed (R1)";
  } else if (kind === "address_change") {
    rules.push("R1");
    actions.push({
      tool: "orders_update_address",
      args: {
        order_id: f.order_id,
        address: f.new_address
      },
      after_approval: needsApproval
    });
    explanation = "Address change processed (R1)";
  } else if (kind === "swap") {
    rules.push("R1");
    actions.push({
      tool: "subscription_swap",
      args: {
        subscription_id: f.subscription_id,
        meal: f.new_meal
      },
      after_approval: needsApproval
    });
    explanation = "Swap request processed (R1)";
  } else if (kind === "missing_item") {
    rules.push("R2");
    if (f.meal_price_cents !== null) {
      const refundAmount = Math.min(f.meal_price_cents, f.order_remaining_cents || f.meal_price_cents);
      money.push({
        kind: "refund",
        amount_cents: refundAmount
      });
    }
    explanation = "Missing item refund processed (R2)";
  } else if (kind === "spoiled_item") {
    rules.push("R3");
    if (f.meal_price_cents !== null) {
      const creditAmount = Math.min(f.meal_price_cents, f.order_remaining_cents || f.meal_price_cents);
      money.push({
        kind: "credit",
        amount_cents: creditAmount
      });
    }
    explanation = "Spoiled item credit processed (R3)";
  } else {
    // R11: Other requests go to handoff
    rules.push("R11");
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Request type outside rules (R11)"
    };
  }

  return {
    outcome: needsApproval ? "pending_approval" : "processed",
    rules: rules,
    money: money,
    actions: actions,
    needs_approval: needsApproval,
    handoff: handoff,
    ask_customer: askCustomer,
    explanation: explanation
  };
}