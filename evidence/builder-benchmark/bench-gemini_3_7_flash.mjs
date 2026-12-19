export const PARAMS = {
  approval_limit_cents: 30000,
  cutoff_tuesday: "Sunday 18:00",
  cutoff_thursday: "Tuesday 18:00",
  cutoff_saturday: "Thursday 18:00",
  complaint_window_days: 7,
  office_customer_prefix: "office-"
};

export function decide(f, P = PARAMS) {
  // If handoff_trigger is true, hand off before anything else
  if (f.handoff_trigger) {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Handoff triggered (R11)"
    };
  }

  // Check if approval was rejected
  if (f.approval_status === "rejected" || f.office_approval_status === "rejected") {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Approval rejected, handed off to person (R11)"
    };
  }

  // Check for final sale or gift-card paid unclear cases
  if (f.is_final_sale || f.payment_method === "gift_card") {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Final sale or gift-card paid case requires human review (R11)"
    };
  }

  const kind = f.request_kind;

  // Unknown or outside rules request kind
  if (!kind || kind === "other") {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "Request outside standard rules (R11)"
    };
  }

  // Office customer check
  const isOffice = f.is_office_customer || (f.customer_id && typeof f.customer_id === "string" && f.customer_id.startsWith(P.office_customer_prefix));

  // Handle complaint kinds: missing_item and spoiled_item
  if (kind === "missing_item" || kind === "spoiled_item") {
    // Missing required identifiers/details
    if (!f.order_id) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing order ID, ask customer (R9)"
      };
    }

    // Check delivery window (R7)
    if (f.delivered_at) {
      const deliveredMs = Date.parse(f.delivered_at.slice(0, 10));
      const nowMs = Date.parse((f.virtual_now || "").slice(0, 10));
      if (!isNaN(deliveredMs) && !isNaN(nowMs)) {
        const diffDays = (nowMs - deliveredMs) / (1000 * 60 * 60 * 24);
        if (diffDays > P.complaint_window_days) {
          return {
            outcome: "handoff",
            rules: ["R7", "R11"],
            money: [],
            actions: [],
            needs_approval: false,
            handoff: true,
            ask_customer: false,
            explanation: "Complaint outside 7-day window, handed off to person (R7, R11)"
          };
        }
      }
    }

    if (kind === "spoiled_item") {
      if (!f.photo_provided) {
        return {
          outcome: "ask_customer",
          rules: ["R3", "R9"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation: "Photo required for spoiled item credit (R3, R9)"
        };
      }

      if (f.meal_price_cents == null) {
        return {
          outcome: "handoff",
          rules: ["R3"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: "Meal price unknown for store credit, handing off"
        };
      }

      let creditAmount = f.meal_price_cents;
      const rulesApplied = ["R3"];

      if (f.order_remaining_cents != null && creditAmount > f.order_remaining_cents) {
        creditAmount = f.order_remaining_cents;
        rulesApplied.push("R10");
      }

      if (creditAmount <= 0) {
        return {
          outcome: "decline",
          rules: rulesApplied,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: "No remaining refundable amount (R10)"
        };
      }

      let needsApproval = false;
      if (isOffice) {
        rulesApplied.push("R5");
        if (f.office_approval_status !== "approved") {
          needsApproval = true;
        }
      }

      return {
        outcome: "credit",
        rules: rulesApplied,
        money: [{ kind: "credit", amount_cents: creditAmount }],
        actions: [],
        needs_approval: needsApproval,
        handoff: false,
        ask_customer: false,
        explanation: "Store credit for spoiled item (R3)"
      };
    }

    if (kind === "missing_item") {
      if (f.meal_price_cents == null) {
        return {
          outcome: "handoff",
          rules: ["R2"],
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: "Meal price unknown for refund, handing off"
        };
      }

      let refundAmount = f.meal_price_cents;
      const rulesApplied = ["R2"];

      if (f.order_remaining_cents != null && refundAmount > f.order_remaining_cents) {
        refundAmount = f.order_remaining_cents;
        rulesApplied.push("R10");
      }

      if (refundAmount <= 0) {
        return {
          outcome: "decline",
          rules: rulesApplied,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: "No remaining refundable amount (R10)"
        };
      }

      let needsApproval = false;
      if (refundAmount >= P.approval_limit_cents) {
        rulesApplied.push("R4");
        if (f.approval_status !== "approved") {
          needsApproval = true;
        }
      }
      if (isOffice) {
        rulesApplied.push("R5");
        if (f.office_approval_status !== "approved") {
          needsApproval = true;
        }
      }

      return {
        outcome: "refund",
        rules: rulesApplied,
        money: [{ kind: "refund", amount_cents: refundAmount }],
        actions: [],
        needs_approval: needsApproval,
        handoff: false,
        ask_customer: false,
        explanation: "Refund for missing item (R2)"
      };
    }
  }

  // Handle subscription changes and address changes (R1, R5, R6, R9)
  if (kind === "swap") {
    if (!f.subscription_id || !f.new_meal) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription ID or meal choice (R9)"
      };
    }

    // Allergen check (R6)
    const subAllergens = f.subscription_allergens || [];
    const mealAllergens = f.new_meal_allergens || [];
    const hasConflict = subAllergens.some((a) => mealAllergens.includes(a));
    if (hasConflict) {
      return {
        outcome: "decline",
        rules: ["R6"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: false,
        explanation: "Meal contains customer allergen (R6)"
      };
    }

    const rulesApplied = ["R1", "R6"];
    let needsApproval = false;
    if (isOffice) {
      rulesApplied.push("R5");
      if (f.office_approval_status !== "approved") {
        needsApproval = true;
      }
    }

    return {
      outcome: "swap",
      rules: rulesApplied,
      money: [],
      actions: [
        {
          tool: "subscription_swap",
          args: {
            subscription_id: f.subscription_id,
            meal: f.new_meal
          },
          after_approval: needsApproval
        }
      ],
      needs_approval: needsApproval,
      handoff: false,
      ask_customer: false,
      explanation: "Swap meal for subscription (R1, R6)"
    };
  }

  if (kind === "skip") {
    if (!f.subscription_id || !f.target_week) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription ID or target week (R9)"
      };
    }

    const rulesApplied = ["R1"];
    let needsApproval = false;
    if (isOffice) {
      rulesApplied.push("R5");
      if (f.office_approval_status !== "approved") {
        needsApproval = true;
      }
    }

    return {
      outcome: "skip",
      rules: rulesApplied,
      money: [],
      actions: [
        {
          tool: "subscription_skip",
          args: {
            subscription_id: f.subscription_id,
            week: f.target_week
          },
          after_approval: needsApproval
        }
      ],
      needs_approval: needsApproval,
      handoff: false,
      ask_customer: false,
      explanation: "Skip subscription week (R1)"
    };
  }

  if (kind === "pause") {
    if (!f.subscription_id || !f.target_week) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription ID or pause until week (R9)"
      };
    }

    const rulesApplied = ["R1"];
    let needsApproval = false;
    if (isOffice) {
      rulesApplied.push("R5");
      if (f.office_approval_status !== "approved") {
        needsApproval = true;
      }
    }

    return {
      outcome: "pause",
      rules: rulesApplied,
      money: [],
      actions: [
        {
          tool: "subscription_pause",
          args: {
            subscription_id: f.subscription_id,
            until_week: f.target_week
          },
          after_approval: needsApproval
        }
      ],
      needs_approval: needsApproval,
      handoff: false,
      ask_customer: false,
      explanation: "Pause subscription until week (R1)"
    };
  }

  if (kind === "cancel") {
    if (!f.subscription_id) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing subscription ID (R9)"
      };
    }

    const rulesApplied = ["R1"];
    let needsApproval = false;
    if (isOffice) {
      rulesApplied.push("R5");
      if (f.office_approval_status !== "approved") {
        needsApproval = true;
      }
    }

    return {
      outcome: "cancel",
      rules: rulesApplied,
      money: [],
      actions: [
        {
          tool: "subscription_cancel",
          args: {
            subscription_id: f.subscription_id
          },
          after_approval: needsApproval
        }
      ],
      needs_approval: needsApproval,
      handoff: false,
      ask_customer: false,
      explanation: "Cancel subscription (R1)"
    };
  }

  if (kind === "address_change") {
    if (!f.order_id || !f.new_address) {
      return {
        outcome: "ask_customer",
        rules: ["R9"],
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: "Missing order ID or new address (R9)"
      };
    }

    const rulesApplied = ["R1"];
    let needsApproval = false;
    if (isOffice) {
      rulesApplied.push("R5");
      if (f.office_approval_status !== "approved") {
        needsApproval = true;
      }
    }

    return {
      outcome: "address_change",
      rules: rulesApplied,
      money: [],
      actions: [
        {
          tool: "orders_update_address",
          args: {
            order_id: f.order_id,
            address: f.new_address
          },
          after_approval: needsApproval
        }
      ],
      needs_approval: needsApproval,
      handoff: false,
      ask_customer: false,
      explanation: "Update order delivery address (R1)"
    };
  }

  return {
    outcome: "handoff",
    rules: ["R11"],
    money: [],
    actions: [],
    needs_approval: false,
    handoff: true,
    ask_customer: false,
    explanation: "Unmatched case handled by person (R11)"
  };
}