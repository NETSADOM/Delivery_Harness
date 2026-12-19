// What the app may DO, in plain code: which of the client's tools are business actions, whether an action decided
// by the code (or the agent) is valid, and whether two actions are the same. The gate and the live app share this file,
// so what the checks test is what the app carries out.
const snake = n => String(n ?? "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[.\-/]+/g, "_").toLowerCase();
const CONTRACT = /^(view|ask_person|mark_build_complete|report_change_live|practice_reset)$/;
const READ = /(^|_)(get|list|find|search|read|lookup|show|fetch|view|describe|query)(_|$)|(^|_)(history|status|state|count|availability|balance)$|^policy_/;
const SETS = /(^|_)(set|update|change|create|add|mark)(_|$)/;
const COMMS = /^(helpdesk|ticket|tickets|inbox|support|teamchat|chat|mail|email|slack|sms)_|(^|_)(reply|note|notes|comment|post|message|notify|email|sms)(_|$)|approv/;
const MONEY = /refund|credit|charge|pay|payout|transfer|adjust|waive|compensat/;
const PLUMBING = /idempotency/i;
const FREE_TEXT = /text|body|message|reason|note|comment|summary|description/i;

/** Anything not clearly a read is a write: an unknown verb (book, reserve, dispatch) must never run while gathering facts. */
export const isWriteTool = t => { const n = snake(t?.name); return !!t?.inputSchema?.properties?.idempotency_key || !(READ.test(n) && !SETS.test(n)); };
export const isMoneyTool = t => isWriteTool(t) && (!!t?.inputSchema?.properties?.amount || MONEY.test(snake(t?.name)));
const AMOUNT_ARGS = ["amount", "amount_cents", "value", "credit_cents", "refund_cents"];
export const amountOf = (args = {}) => { for (const k of AMOUNT_ARGS) if (args?.[k] != null && Number.isFinite(Number(args[k]))) return Math.round(Number(args[k])); return null; };
const hasAmount = t => AMOUNT_ARGS.some(k => t?.inputSchema?.properties?.[k]);

/** A business action changes the client's records and is neither talk (replies, notes, posts, case status) nor a payment with an amount. */
export const isActionTool = t => { const n = snake(t?.name); return isWriteTool(t) && !CONTRACT.test(n) && !COMMS.test(n) && !(isMoneyTool(t) && hasAmount(t)); };
export const actionCatalog = tools => Object.values(tools ?? {}).filter(isActionTool).map(t => ({
  tool: t.name, description: String(t.description ?? "").slice(0, 200),
  args: Object.fromEntries(Object.entries(t.inputSchema?.properties ?? {}).filter(([k]) => !PLUMBING.test(k)).map(([k, v]) => [k, v.enum ? { type: v.type ?? "string", values: v.enum } : { type: v.type ?? "any" }])),
  required: (t.inputSchema?.required ?? []).filter(k => !PLUMBING.test(k))
}));

const blank = v => v === undefined || v === null || v === "";
const norm = v => Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, norm(v[k])]))
  : typeof v === "string" ? (v.trim() !== "" && String(Number(v)) === v.trim() ? Number(v) : v.trim().toLowerCase()) : v;
export const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
export const listOf = d => Array.isArray(d?.actions) ? d.actions : [];

/** What is wrong with the shape of these actions. `live` also requires every required argument to have a value. */
export function shapeProblems(actions, catalog, { live = false } = {}) {
  const bad = [];
  for (const x of actions) {
    const c = catalog.find(c => c.tool === x?.tool);
    if (!c) { bad.push(`${x?.tool} is not one of the client's actions`); continue; }
    const args = x.args ?? {};
    for (const [k, v] of Object.entries(args)) {
      if (!c.args[k]) bad.push(`${c.tool} has no argument ${k}`);
      else if (!blank(v) && c.args[k].values && !c.args[k].values.includes(v)) bad.push(`${c.tool}.${k}=${v} is not one of ${c.args[k].values.join("|")}`);
    }
    for (const k of c.required) if (!(k in args) || live && blank(args[k])) if (!FREE_TEXT.test(k)) bad.push(`${c.tool} is missing ${k}`);
  }
  return bad;
}

/** Expected actions against decided ones: the same tools, the same number of times, and every argument the check names. */
export function compareActions(expected, actual) {
  const bad = [], left = [...actual];
  const misses = (e, a) => Object.entries(e.args ?? {}).filter(([k, v]) => !FREE_TEXT.test(k) && !same(v, a.args?.[k])).map(([k]) => k);
  for (const e of expected) {
    const mine = left.filter(a => a?.tool === e.tool);
    if (!mine.length) { bad.push(`missing action ${e.tool}`); continue; }
    const best = mine.map(a => ({ a, m: misses(e, a) })).sort((x, y) => x.m.length - y.m.length)[0];
    for (const k of best.m) bad.push(`${e.tool}.${k} ${JSON.stringify(best.a.args?.[k])} != ${JSON.stringify(e.args[k])}`);
    left.splice(left.indexOf(best.a), 1);
  }
  for (const a of left) bad.push(`unexpected action ${a?.tool}`);
  return bad;
}

/** Ids an action uses must be ids the app actually read (or was given): an invented id never reaches the client's tools. */
export function ungroundedIds(actions, sources) {
  const seen = new Set(); const walk = (o, d = 0) => { if (o == null || d > 8) return; if (typeof o === "object") { for (const v of Object.values(o)) walk(v, d + 1); } else seen.add(String(o)); };
  for (const s of sources) walk(s);
  return actions.flatMap(x => Object.entries(x.args ?? {}).filter(([k, v]) => /(^|_)ids?$/i.test(k) && !blank(v)).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).filter(i => !seen.has(String(i))).map(i => `${x.tool}.${k}=${i} is not in the records`)));
}

const PAYOUT = /refund|credit|return|reimburs|compensat|payout|goodwill/i;
const cents = xs => xs.reduce((s, m) => s + Math.abs(Number(m?.amount_cents) || 0), 0);
/** Money the business pays out (a refund, a credit), as against a fee it keeps or charges. */
export const isPayout = m => PAYOUT.test(String(m?.kind)) || !/fee|charge|penalt/i.test(String(m?.kind));
export const paidOut = d => cents((d?.money ?? []).filter(isPayout));
export const charged = d => cents((d?.money ?? []).filter(m => !isPayout(m)));
/** A tool that takes money from the customer (billing_charge), not one that gives it back (billing_refund_charge). */
export const isChargeTool = t => /charge|invoice|debit/.test(snake(t?.name)) && !PAYOUT.test(snake(t?.name));
/** Where two decisions on one case differ in what they would DO. Wording, rule ids and explanations do not count. */
export function disagreement(a, b) {
  const bad = ["handoff", "ask_customer"].filter(k => !!a?.[k] !== !!b?.[k]);
  if (paidOut(a) !== paidOut(b)) bad.push(`paid out ${paidOut(a)} / ${paidOut(b)}`);
  if (charged(a) !== charged(b)) bad.push(`charged ${charged(a)} / ${charged(b)}`);
  return [...bad, ...compareActions(listOf(a), listOf(b))];
}

/** Numbers the client's records hold (as numbers: digits inside a customer's text do not count). */
export function recordNumbers(records) {
  // Some clients write prices as text in whole units ("12.50"): those count in cents. Only a field that is nothing but the
  // price counts, so an amount inside a customer's sentence never does.
  const nums = new Set(); const walk = (o, d = 0) => {
    if (o == null || d > 8) return;
    if (typeof o === "number") { nums.add(o); if (!Number.isInteger(o)) nums.add(Math.round(o * 100)); }
    else if (typeof o === "string") { if (/^\s*[€$£]?\s*\d{1,7}\.\d{2}\s*$/.test(o)) nums.add(Math.round(Number(o.replace(/[^\d.]/g, "")) * 100)); }
    else if (typeof o === "object") for (const [k, v] of Object.entries(o)) if (typeof v !== "string" || !/^(text|body|message|note|comment)$/i.test(k)) walk(v, d + 1);
  };
  for (const r of records) walk(r.result);
  return nums;
}
const toCents = v => typeof v === "number" ? (Number.isInteger(v) ? v : Math.round(v * 100)) : typeof v === "string" && /^\s*[€$£]?\s*\d{1,7}\.\d{2}\s*$/.test(v) ? Math.round(Number(v.replace(/[^\d.]/g, "")) * 100) : null;
/** Amounts an order's lines add up to: some or all pieces of a line, and lines together. What went wrong is often more than one piece. */
export function lineAmounts(records) {
  const out = new Set(), walk = (o, d = 0) => {
    if (!o || typeof o !== "object" || d > 8) return;
    if (Array.isArray(o)) {
      const lines = o.map(x => { const p = Object.entries(x && typeof x === "object" ? x : {}), price = p.find(([k, v]) => /price|amount|cost/i.test(k) && toCents(v) > 0), q = p.find(([k, v]) => /^(qty|quantity|count|units)$/i.test(k) && Number.isInteger(v)); return price ? [toCents(price[1]), Math.min(q?.[1] ?? 1, 100)] : null; }).filter(Boolean).slice(0, 8);
      let sums = new Set([0]);
      for (const [p, q] of lines) { const next = new Set(sums); for (const s of sums) for (let n = 1; n <= q; n++) if (next.size < 5000) next.add(s + n * p); sums = next; }
      for (const s of sums) if (s) out.add(s);
    }
    for (const v of Object.values(o)) walk(v, d + 1);
  };
  for (const r of records) walk(r.result);
  return out;
}
/** An amount is grounded when it is a record amount or a sum of up to three, less at most one of the client's own fees. */
export function groundedAmount(cents, nums, params = {}) {
  const ns = [...nums].filter(n => Number.isInteger(n) && n > 0).slice(0, 60);
  const fees = [0, ...Object.entries(params).filter(([k, v]) => /cents|fee/i.test(k) && Number.isInteger(v)).map(([, v]) => v)];
  return fees.some(f => { const t = cents + f; return nums.has(t) || ns.includes(t) || ns.some((a, i) => ns.some((b, j) => j >= i && (a + b === t || ns.some((c, k) => k >= j && a + b + c === t)))); });
}
