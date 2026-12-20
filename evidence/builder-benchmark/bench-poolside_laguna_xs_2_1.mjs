export const PARAMS = {
  approval_limit_cents: 30000,
  cutoff_tuesday: "Sunday 18:00",
  cutoff_thursday: "Tuesday 18:00",
  cutoff_saturday: "Thursday 18:00",
  complaint_window_days: 7,
  office_customer_prefix: "office-"
};

function parseCutoff(cutoffStr, deliveryDay) {
  const dayMap = {
    "Tuesday": 2,
    "Thursday": 4,
    "Saturday": 6
  };
  const parts = cutoffStr.split(" ");
  const dayName = parts[0];
  const timeParts = parts[1].split(":");
  const hours = parseInt(timeParts[0], 10);
  const minutes = parseInt(timeParts[1], 10);
  const dayOffset = dayMap[dayName] - dayMap[deliveryDay];
  const daysToAdd = dayOffset <= 0 ? dayOffset + 7 : dayOffset;
  return { daysToAdd, hours, minutes };
}

function getCutoffForDelivery(deliveryDay, virtualNow) {
  const cutoffStr = {
    "Tuesday": PARAMS.cutoff_thursday,
    "Thursday": PARAMS.cutoff_saturday,
    "Saturday": PARAMS.cutoff_tuesday
  }[deliveryDay];
  if (!cutoffStr) return null;
  const { daysToAdd, hours, minutes } = parseCutoff(cutoffStr, deliveryDay);
  const nowDate = new Date(virtualNow);
  const cutoffDate = new Date(nowDate);
  cutoffDate.setDate(nowDate.getDate() + daysToAdd);
  cutoffDate.setHours(hours, minutes, 0, 0);
  return cutoffDate.toISOString();
}

function daysBetween(date1, date2) {
  const d1 = new Date(date1);
  const d2 = new Date(date2);
  const utc1 = Date.UTC(d1.getFullYear(), d1.getMonth(), d1.getDate());
  const utc2 = Date.UTC(d2.getFullYear(), d2.getMonth(), d2.getDate());
  return Math.floor((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

export function decide(f, P = PARAMS) {
  const rules = [];
  const money = [];
  const actions = [];
  let outcome = "decline";
  let needsApproval = false;
  let handoff = false;
  let askCustomer = false;
  let explanation = "";

  if (f.handoff_trigger) {
    return {
      outcome: "handoff",
      rules: ["R11"],
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: "R11"
    };
  }

  const requestKind = f.request_kind;
  const deliveryDay = f.delivery_day;
  const virtualNow = f.virtual_now;
  const cutoffAt = f.cutoff_at;
  const deliveredAt = f.delivered_at;
  const mealPrice = f.meal_price_cents;
  const orderRemaining = f.order_remaining_cents;
  const isOffice = f.is_office_customer;
  const photoProvided = f.photo_provided;
  const approvalStatus = f.approval_status;
  const officeApprovalStatus = f.office_approval_status;
  const isFinalSale = f.is_final_sale;
  const paymentMethod = f.payment_method;
  const newAddress = f.new_address;
  const newMeal = f.new_meal;
  const subscriptionAllergens = f.subscription_allergens;
  const newMealAllergens = f.new_meal_allergens;
  const targetWeek = f.target_week;
  const orderTotal = f.order_total_cents;

  if (requestKind === "missing_item" || requestKind === "spoiled_item") {
    if (!deliveredAt) {
      askCustomer = true;
      rules.push("R9");
      explanation = "R9";
      return {
        outcome: "ask_customer",
        rules,
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation
      };
    }

    const daysSinceDelivery = daysBetween(deliveredAt, virtualNow);
    if (daysSinceDelivery > P.complaint_window_days) {
      handoff = true;
      rules.push("R7", "R11");
      explanation = "R7, R11";
      return {
        outcome: "handoff",
        rules,
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation
      };
    }

    if (requestKind === "spoiled_item") {
      if (!photoProvided) {
        askCustomer = true;
        rules.push("R3", "R9");
        explanation = "R3, R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      if (mealPrice === null || mealPrice === undefined) {
        handoff = true;
        rules.push("R11");
        explanation = "R11";
        return {
          outcome: "handoff",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation
        };
      }
      money.push({ kind: "credit", amount_cents: mealPrice });
      rules.push("R3");
      explanation = "R3";
    } else {
      if (mealPrice === null || mealPrice === undefined) {
        handoff = true;
        rules.push("R11");
        explanation = "R11";
        return {
          outcome: "handoff",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation
        };
      }
      const refundAmount = Math.min(mealPrice, orderRemaining !== null && orderRemaining !== undefined ? orderRemaining : mealPrice);
      if (refundAmount <= 0) {
        rules.push("R10");
        explanation = "R10";
        return {
          outcome: "decline",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation
        };
      }
      money.push({ kind: "refund", amount_cents: refundAmount });
      rules.push("R2");
      explanation = "R2";
    }

    if (isOffice) {
      needsApproval = true;
      rules.push("R5");
      explanation = "R5";
      return {
        outcome: "refund",
        rules,
        money,
        actions: [],
        needs_approval: true,
        handoff: false,
        ask_customer: false,
        explanation
      };
    }

    if (money[0].amount_cents >= P.approval_limit_cents) {
      needsApproval = true;
      rules.push("R4");
      explanation = "R4";
      return {
        outcome: "refund",
        rules,
        money,
        actions: [],
        needs_approval: true,
        handoff: false,
        ask_customer: false,
        explanation
      };
    }

    return {
      outcome: "refund",
      rules,
      money,
      actions: [],
      needs_approval: false,
      handoff: false,
      ask_customer: false,
      explanation
    };
  }

  if (requestKind === "skip" || requestKind === "pause" || requestKind === "cancel" || requestKind === "address_change" || requestKind === "swap") {
    if (!deliveryDay) {
      askCustomer = true;
      rules.push("R9");
      explanation = "R9";
      return {
        outcome: "ask_customer",
        rules,
        money: [],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation
      };
    }

    if (!cutoffAt) {
      handoff = true;
      rules.push("R11");
      explanation = "R11";
      return {
        outcome: "handoff",
        rules,
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation
      };
    }

    const cutoffTime = new Date(cutoffAt);
    const requestTime = new Date(virtualNow);

    if (requestTime < cutoffTime) {
      rules.push("R1");
      explanation = "R1";
    } else {
      rules.push("R1");
      explanation = "R1";
    }

    if (isOffice) {
      needsApproval = true;
      rules.push("R5");
      explanation = "R5";
      return {
        outcome: requestKind,
        rules,
        money: [],
        actions: [],
        needs_approval: true,
        handoff: false,
        ask_customer: false,
        explanation
      };
    }

    if (requestKind === "address_change") {
      if (!newAddress) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      actions.push({
        tool: "orders_update_address",
        args: { order_id: f.order_id, address: newAddress },
        after_approval: false
      });
    }

    if (requestKind === "cancel") {
      if (!f.subscription_id) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      actions.push({
        tool: "subscription_cancel",
        args: { subscription_id: f.subscription_id },
        after_approval: false
      });
    }

    if (requestKind === "pause") {
      if (!targetWeek) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      if (!f.subscription_id) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      actions.push({
        tool: "subscription_pause",
        args: { subscription_id: f.subscription_id, until_week: targetWeek },
        after_approval: false
      });
    }

    if (requestKind === "skip") {
      if (!targetWeek) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      if (!f.subscription_id) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      actions.push({
        tool: "subscription_skip",
        args: { subscription_id: f.subscription_id, week: targetWeek },
        after_approval: false
      });
    }

    if (requestKind === "swap") {
      if (!newMeal) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      if (!f.subscription_id) {
        askCustomer = true;
        rules.push("R9");
        explanation = "R9";
        return {
          outcome: "ask_customer",
          rules,
          money: [],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation
        };
      }
      if (subscriptionAllergens && newMealAllergens) {
        const hasAllergen = subscriptionAllergens.some(a => newMealAllergens.includes(a));
        if (hasAllergen) {
          handoff = true;
          rules.push("R6", "R11");
          explanation = "R6, R11";
          return {
            outcome: "handoff",
            rules,
            money: [],
            actions: [],
            needs_approval: false,
            handoff: true,
            ask_customer: false,
            explanation
          };
        }
      }
      actions.push({
        tool: "subscription_swap",
        args: { subscription_id: f.subscription_id, meal: newMeal },
        after_approval: false
      });
    }

    return {
      outcome: requestKind,
      rules,
      money: [],
      actions,
      needs_approval: false,
      handoff: false,
      ask_customer: false,
      explanation
    };
  }

  if (requestKind === "other") {
    if (isFinalSale && paymentMethod === "gift_card") {
      handoff = true;
      rules.push("R11");
      explanation = "R11";
      return {
        outcome: "handoff",
        rules,
        money: [],
        actions: [],
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation
      };
    }
    handoff = true;
    rules.push("R11");
    explanation = "R11";
    return {
      outcome: "handoff",
      rules,
      money: [],
      actions: [],
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation
    };
  }

  return {
    outcome: "decline",
    rules: ["R11"],
    money: [],
    actions: [],
    needs_approval: false,
    handoff: false,
    ask_customer: false,
    explanation: "R11"
  };
}