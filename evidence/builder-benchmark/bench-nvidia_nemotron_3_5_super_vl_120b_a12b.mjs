const DAY_MS = 86400000;

export const PARAMS = {
  approval_limit_cents: 30000,
  cutoff_tuesday: "Sunday 18:00",
  cutoff_thursday: "Tuesday 18:00",
  cutoff_saturday: "Thursday 18:00",
  complaint_window_days: 7,
  office_customer_prefix: "office-"
};

function dayDiffDays(a, b) {
  const da = Date.parse(String(a).slice(0, 10));
  const db = Date.parse(String(b).slice(0, 10));
  if (Number.isNaN(da) || Number.isNaN(db)) return NaN;
  return Math.round((da - db) / DAY_MS);
}

function roundHalfUp(x) {
  return Math.floor(x + 0.5);
}

function cutoffForDay(deliveryDay) {
  const map = {
    Tuesday: "cutoff_tuesday",
    Thursday: "cutoff_thursday",
    Saturday: "cutoff_saturday"
  };
  return map[deliveryDay];
}

function parseCutoffTime(spec) {
  const m = String(spec).match(/^(\w+)\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const dayName = m[1];
  const hh = parseInt(m[2], 10);
  const mm = parseInt(m[3], 10);
  const days = { Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6 };
  return { dayIndex: days[dayName], hh, mm };
}

function cutoffDateTime(deliveryDay, spec) {
  const p = parseCutoffTime(spec);
  if (!p || p.dayIndex === undefined) return NaN;
  const base = Date.parse(String(deliveryDay).slice(0, 10));
  if (Number.isNaN(base)) return NaN;
  const d = new Date(base);
  const baseDay = d.getUTCDay();
  let offset = p.dayIndex - baseDay;
  while (offset < 0) offset += 7;
  const cut = new Date(base + offset * DAY_MS);
  cut.setUTCHours(p.hh, p.mm, 0, 0);
  return cut.getTime();
}

export function decide(f, P = PARAMS) {
  const rules = [];
  const money = [];
  const actions = [];
  let needsApproval = false;
  let handoff = false;
  let askCustomer = false;
  const parts = [];

  if (f.handoff_trigger === true) {
    handoff = true;
    rules.push("R11");
    parts.push("handoff trigger");
    return {
      outcome: "handoff",
      rules,
      money,
      actions,
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: parts.join("; ") || "handoff trigger"
    };
  }

  const kind = f.request_kind;

  if (kind === "missing_item" || kind === "spoiled_item") {
    const delivered = f.delivered_at;
    const now = f.virtual_now;
    const windowDays = P.complaint_window_days;
    let inWindow = false;
    if (delivered != null && now != null && windowDays != null) {
      const diff = dayDiffDays(now, delivered);
      inWindow = !Number.isNaN(diff) && diff >= 0 && diff <= windowDays;
    }

    if (delivered == null || now == null || windowDays == null || !inWindow) {
      handoff = true;
      rules.push("R7", "R11");
      parts.push("complaint outside window or missing delivery date");
      return {
        outcome: "handoff",
        rules,
        money,
        actions,
        needs_approval: false,
        handoff: true,
        ask_customer: false,
        explanation: parts.join("; ")
      };
    }

    if (kind === "missing_item") {
      const price = f.meal_price_cents;
      const remaining = f.order_remaining_cents;
      if (price == null || remaining == null) {
        handoff = true;
        rules.push("R2", "R10", "R11");
        parts.push("missing item refund needs meal price and order remaining");
        return {
          outcome: "handoff",
          rules,
          money,
          actions,
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
      let amount = Math.min(price, remaining);
      if (amount <= 0) {
        rules.push("R2", "R10");
        parts.push("missing item refund would exceed order remaining");
        return {
          outcome: "decline",
          rules,
          money,
          actions,
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
      if (amount >= P.approval_limit_cents) {
        needsApproval = true;
        rules.push("R2", "R4", "R10");
        parts.push("missing item refund needs approval");
        return {
          outcome: "refund",
          rules,
          money: [{ kind: "refund", amount_cents: amount }],
          actions: [],
          needs_approval: true,
          handoff: false,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
      rules.push("R2", "R10");
      parts.push("missing item refund within window");
      return {
        outcome: "refund",
        rules,
        money: [{ kind: "refund", amount_cents: amount }],
        actions: [],
        needs_approval: false,
        handoff: false,
        ask_customer: false,
        explanation: parts.join("; ")
      };
    } else {
      if (f.photo_provided === true) {
        const price = f.meal_price_cents;
        const remaining = f.order_remaining_cents;
        if (price == null || remaining == null) {
          handoff = true;
          rules.push("R3", "R10", "R11");
          parts.push("spoiled item credit needs meal price and order remaining");
          return {
            outcome: "handoff",
            rules,
            money,
            actions,
            needs_approval: false,
            handoff: true,
            ask_customer: false,
            explanation: parts.join("; ")
          };
        }
        let amount = Math.min(price, remaining);
        if (amount <= 0) {
          rules.push("R3", "R10");
          parts.push("spoiled item credit would exceed order remaining");
          return {
            outcome: "decline",
            rules,
            money,
            actions,
            needs_approval: false,
            handoff: false,
            ask_customer: false,
            explanation: parts.join("; ")
          };
        }
        if (amount >= P.approval_limit_cents) {
          needsApproval = true;
          rules.push("R3", "R4", "R10");
          parts.push("spoiled item credit needs approval");
          return {
            outcome: "credit",
            rules,
            money: [{ kind: "credit", amount_cents: amount }],
            actions: [],
            needs_approval: true,
            handoff: false,
            ask_customer: false,
            explanation: parts.join("; ")
          };
        }
        rules.push("R3", "R10");
        parts.push("spoiled item credit with photo within window");
        return {
          outcome: "credit",
          rules,
          money: [{ kind: "credit", amount_cents: amount }],
          actions: [],
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      } else {
        askCustomer = true;
        rules.push("R3", "R9");
        parts.push("spoiled item needs photo");
        return {
          outcome: "ask_customer",
          rules,
          money,
          actions,
          needs_approval: false,
          handoff: false,
          ask_customer: true,
          explanation: parts.join("; ")
        };
      }
    }
  }

  if (kind === "skip" || kind === "pause" || kind === "cancel" || kind === "address_change" || kind === "swap") {
    const deliveryDay = f.delivery_day;
    const cutoffSpec = deliveryDay ? P[cutoffForDay(deliveryDay)] : undefined;
    const cutoffTime = f.cutoff_at != null ? Date.parse(String(f.cutoff_at)) : NaN;
    const received = f.virtual_now != null ? Date.parse(String(f.virtual_now)) : NaN;
    let beforeCutoff = false;
    if (!Number.isNaN(cutoffTime) && !Number.isNaN(received)) {
      beforeCutoff = received <= cutoffTime;
    } else if (!Number.isNaN(received) && deliveryDay && cutoffSpec) {
      const computed = cutoffDateTime(deliveryDay, cutoffSpec);
      if (!Number.isNaN(computed)) {
        beforeCutoff = received <= computed;
      }
    }

    const office = f.is_office_customer === true;
    const officeApproved = f.office_approval_status === "approved";
    const officeRejected = f.office_approval_status === "rejected";

    if (office) {
      if (officeRejected) {
        handoff = true;
        rules.push("R5", "R11");
        parts.push("office order approval rejected");
        return {
          outcome: "handoff",
          rules,
          money,
          actions,
          needs_approval: false,
          handoff: true,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
      if (!officeApproved) {
        needsApproval = true;
        rules.push("R5");
        parts.push("office order needs Tomás approval");
        return {
          outcome: kind,
          rules,
          money,
          actions: [],
          needs_approval: true,
          handoff: false,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
    }

    if (kind === "swap") {
      const allergens = f.subscription_allergens;
      const mealAllergens = f.new_meal_allergens;
      const conflict =
        Array.isArray(allergens) &&
        Array.isArray(mealAllergens) &&
        mealAllergens.some((m) => allergens.includes(m));
      if (conflict) {
        rules.push("R6");
        parts.push("swap would add allergen");
        return {
          outcome: "decline",
          rules,
          money,
          actions,
          needs_approval: false,
          handoff: false,
          ask_customer: false,
          explanation: parts.join("; ")
        };
      }
    }

    let target = null;
    if (kind === "skip") target = f.target_week;
    if (kind === "pause") target = f.target_week;
    if (kind === "address_change") target = f.new_address;
    if (kind === "swap") target = f.new_meal;

    if (target == null || target === "") {
      askCustomer = true;
      rules.push("R9");
      parts.push(kind + " needs missing detail");
      return {
        outcome: "ask_customer",
        rules,
        money,
        actions,
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: parts.join("; ")
      };
    }

    const id = f.subscription_id;
    if (id == null || id === "") {
      askCustomer = true;
      rules.push("R9");
      parts.push(kind + " needs subscription id");
      return {
        outcome: "ask_customer",
        rules,
        money,
        actions,
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: parts.join("; ")
      };
    }

    const orderId = f.order_id;
    if (kind === "address_change" && (orderId == null || orderId === "")) {
      askCustomer = true;
      rules.push("R9");
      parts.push("address change needs order id");
      return {
        outcome: "ask_customer",
        rules,
        money,
        actions,
        needs_approval: false,
        handoff: false,
        ask_customer: true,
        explanation: parts.join("; ")
      };
    }

    const weekEffect = beforeCutoff ? "current week" : "following week";
    rules.push("R1");
    parts.push(kind + " " + weekEffect);

    let tool = "";
    const args = {};
    if (kind === "skip") {
      tool = "subscription_skip";
      args.subscription_id = id;
      args.week = target;
    } else if (kind === "pause") {
      tool = "subscription_pause";
      args.subscription_id = id;
      args.until_week = target;
    } else if (kind === "cancel") {
      tool = "subscription_cancel";
      args.subscription_id = id;
    } else if (kind === "address_change") {
      tool = "orders_update_address";
      args.order_id = orderId;
      args.address = target;
    } else if (kind === "swap") {
      tool = "subscription_swap";
      args.subscription_id = id;
      args.meal = target;
    }

    actions.push({ tool, args, after_approval: needsApproval });

    return {
      outcome: kind,
      rules,
      money,
      actions,
      needs_approval,
      handoff: false,
      ask_customer: false,
      explanation: parts.join("; ")
    };
  }

  if (kind === "other") {
    handoff = true;
    rules.push("R11");
    parts.push("outside rules");
    return {
      outcome: "handoff",
      rules,
      money,
      actions,
      needs_approval: false,
      handoff: true,
      ask_customer: false,
      explanation: parts.join("; ")
    };
  }

  askCustomer = true;
  rules.push("R9");
  parts.push("unknown request kind");
  return {
    outcome: "ask_customer",
    rules,
    money,
    actions,
    needs_approval: false,
    handoff: false,
    ask_customer: true,
    explanation: parts.join("; ")
  };
}