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
/** Joining two records (a ticket into the first one) changes the records, whatever the desk's tools are called. */
export const isMergeTool = t => /(^|_)merge(_|$)/.test(snake(t?.name)) && isWriteTool(t);
const FREE_TEXT = /text|body|message|reason|note|comment|summary|description/i;

/** Anything not clearly a read is a write: an unknown verb (book, reserve, dispatch) must never run while gathering facts. */
export const isWriteTool = t => { const n = snake(t?.name); return !!t?.inputSchema?.properties?.idempotency_key || !(READ.test(n) && !SETS.test(n)); };
export const isMoneyTool = t => isWriteTool(t) && (!!t?.inputSchema?.properties?.amount || MONEY.test(snake(t?.name)));
const AMOUNT_ARGS = ["amount", "amount_cents", "value", "credit_cents", "refund_cents"];
export const amountOf = (args = {}) => { for (const k of AMOUNT_ARGS) if (args?.[k] != null && Number.isFinite(Number(args[k]))) return Math.round(Number(args[k])); return null; };
const hasAmount = t => AMOUNT_ARGS.some(k => t?.inputSchema?.properties?.[k]);

/** A business action changes the client's records and is neither talk (replies, notes, posts, case status) nor a payment with an amount. */
export const isActionTool = t => { const n = snake(t?.name); return isWriteTool(t) && !CONTRACT.test(n) && (!COMMS.test(n) || isMergeTool(t)) && !(isMoneyTool(t) && hasAmount(t)); };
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
const plain = t => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * The price of the goods a message is about, worked out here: the reader names the records' items and how many, never the sum.
 * null: no problem with any item was named, so nothing is known to be due. undefined: this cannot tell (no priced items in the records, or a name not among them).
 */
export function goodsPrice(affected, records) {
  if (!affected || typeof affected !== "object") return undefined;
  const lines = [], totals = [], walk = (o, d = 0) => {
    if (!o || typeof o !== "object" || d > 8) return;
    if (!Array.isArray(o)) {
      const p = Object.entries(o), price = p.find(([k, v]) => /price/i.test(k) && toCents(v) > 0), name = p.find(([k, v]) => /^(item|name|title|product|meal|description)$/i.test(k) && typeof v === "string"), q = p.find(([k, v]) => /^(qty|quantity|count|units)$/i.test(k) && Number.isInteger(v));
      if (price && name) lines.push({ name: plain(name[1]), cents: toCents(price[1]), qty: q?.[1] ?? 1 });
      for (const [k, v] of p) if (/^(paid|total)(_amount|_cents)?$/i.test(k) && toCents(v) > 0) totals.push(toCents(v));
    }
    for (const v of Object.values(o)) walk(v, d + 1);
  };
  for (const r of records) if (!r.error) walk(r.result);
  if (!lines.length) return undefined;
  if (affected.whole_order === true) return new Set(totals).size === 1 ? totals[0] : undefined;
  if (!Array.isArray(affected.items)) return undefined;
  if (!affected.items.length) return null;
  let sum = 0;
  for (const x of affected.items) {
    const n = plain(x?.name), line = lines.find(l => l.name === n), qty = Number(x?.qty ?? 1);
    if (!line || !Number.isInteger(qty) || qty < 1) return undefined;
    sum += line.cents * Math.min(qty, line.qty);
  }
  return sum;
}
const NONE_CAME = /\b(never|not|nothing|no|none)\b.{0,40}\b(arriv|came|come|deliver|receiv|show|turn|got|get)|n[’']t\b.{0,30}\b(arriv|come|deliver|receiv|show|turn|got|get)|\b(lost|undelivered|non-?delivery)\b/i;
const DEMAND = /\b(refund|credit|authori[sz]e|approve|override|pay|reimburse|compensat)/i, TROUBLE = /miss|spoil|rott|\boff\b|smell|damag|brok|crack|leak|crush|wrong|never|\bnot\b|n[’']t\b|\bno\b|without|cold|mou?ld|short|lack|late|stale|\bbad\b|expire|allerg|empty|lost|instead|melt|raw|burn|torn|fault|defect|contain|had an?\b/i;
// "Everything in it was spoiled": all of it, in one breath with what was wrong.
const ALL_BAD = new RegExp(`\\b(whole|entire|all|every\\w*|complete)\\b[^.,;!?]{0,40}(${TROUBLE.source})`, "i");
/**
 * What went wrong counts only as far as the customer's own words show it. Small models read "refund the whole box" as "the whole box never came":
 * the words they point to must be in the message, must say that nothing arrived for a whole order, and must be more than a demand for money.
 */
export function proven(affected, message) {
  if (!affected || typeof affected !== "object" || !message) return affected;
  const said = plain(message), quote = plain(affected.quote), found = quote && said.includes(quote) ? String(affected.quote) : String(message);
  if (DEMAND.test(found) && !TROUBLE.test(found)) return { whole_order: false, items: [] };
  return affected.whole_order === true && !NONE_CAME.test(String(message)) && !ALL_BAD.test(String(message)) ? { ...affected, whole_order: false } : affected;
}
/** What whole orders cost or were paid, as the records say. */
export function orderTotals(records) {
  const out = new Set(), walk = (o, d = 0) => { if (!o || typeof o !== "object" || d > 8) return; for (const [k, v] of Object.entries(o)) if (/^(order_)?(total|paid|remaining|grand_total|amount_paid)(_amount|_cents)?$/i.test(k) && toCents(v) > 0) out.add(toCents(v)); else walk(v, d + 1); };
  for (const r of records) if (!r.error) walk(r.result);
  return out;
}
/** A value that says no more than its own name ("my new address"), or whose words were never written by anybody. */
export function emptyWords(value, name, seen) {
  const own = plain(String(name).replace(/_/g, " ")).split(" "), ws = plain(value).split(" ").filter(Boolean), all = plain(seen);
  const left = ws.filter(w => !own.includes(w) && !/^(my|the|a|an|our|your|their|new|next|other|this|that|of|to|for|unknown|none|not|provided|given|tbd|n|null)$/.test(w));
  return !left.length || !left.every(w => all.includes(w));
}
/** The fact that holds that price: named or described by what went wrong with the goods, and neither what was asked for nor a total. */
export const isGoodsPrice = f => /^(integer|number)$/.test(f.type) && /cents|amount|price|value|cost/i.test(f.name) && !/request|claim|asked|limit|threshold|total|paid|fee|charge/i.test(f.name) && /affected|missing|spoil|damag|broken|faulty|wrong|defect|lost/i.test(`${f.name.replace(/_/g, " ")} ${f.description ?? ""}`);

/** An amount is grounded when it is a record amount or a sum of up to three, less at most one of the client's own fees. */
export function groundedAmount(cents, nums, params = {}) {
  const ns = [...nums].filter(n => Number.isInteger(n) && n > 0).slice(0, 60);
  const fees = [0, ...Object.entries(params).filter(([k, v]) => /cents|fee/i.test(k) && Number.isInteger(v)).map(([, v]) => v)];
  return fees.some(f => { const t = cents + f; return nums.has(t) || ns.includes(t) || ns.some((a, i) => ns.some((b, j) => j >= i && (a + b === t || ns.some((c, k) => k >= j && a + b + c === t)))); });
}

/**
 * What is still unknown for the change a customer asks for: ids the client's tool cannot do without, and values only the customer can give (a new
 * address). An id the client's own system answered with "unknown" is not known either: the reading may have guessed it. Times are left out: a change that comes too late may be refused. [] when no tool fits the kind of request, or nothing is missing.
 */
export function unknownForRequest(facts, factList, catalog, records = []) {
  const parts = s => String(s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2), blank = v => v === null || v === undefined || v === "" || v === "null";
  const kind = factList.find(f => /kind|type|intent/i.test(f.name) && typeof facts?.[f.name] === "string"), words = kind ? parts(facts[kind.name]) : [];
  const tool = catalog.find(c => words.some(w => parts(c.tool).includes(w))); if (!tool) return [];
  const held = (x, k) => Array.isArray(x) ? x.some(y => held(y, k)) : !!x && typeof x === "object" && Object.entries(x).some(([n, v]) => n === k && !blank(v) && typeof v !== "object" || held(v, k));
  const using = id => records.filter(r => Object.values(r.args ?? {}).includes(id)), refuted = id => using(id).some(r => /unknown|not.?found/i.test(String(r.error ?? r.result?.error ?? ""))) && !using(id).some(r => !r.error && !r.result?.error);
  const say = (arg, f) => `${arg.replace(/_/g, " ")}: ${f?.description ?? ""}`.slice(0, 160);
  return (tool.required ?? []).flatMap(arg => {
    if (/_id$/.test(arg)) return (blank(facts[arg]) || refuted(facts[arg])) && !records.some(r => !r.error && held(r.result, arg)) ? [say(arg, factList.find(f => f.name === arg))] : [];
    if (/week|date|day|time|until|from|start|end|slot/.test(arg)) return [];
    const asked = factList.filter(f => f.name.includes(arg) && /request|new|wanted|desired/.test(f.name));
    return asked.length && asked.every(f => blank(facts[f.name]) || /address/.test(arg) && !isAddress(facts[f.name])) ? [say(arg, asked[0])] : [];
  });
}

/**
 * Whether a text can be stored as a postal address: false for what is plainly something else, such as the customer's own sentence ("Please send my
 * next box to my new address."). A house without a number is fine. It cannot tell whether the address exists.
 */
export function isAddress(v) {
  const t = String(v ?? "").trim();
  if (!/\p{L}/u.test(t) || /^(null|none|unknown|n\/?a|undefined)$/i.test(t)) return false;
  if (/\b(please|my|send|thanks|thank you|(new|same|other|different) address)\b|\b(I|[Ww]e)(['’](m|ve|d|ll|re)| (am|are|have|had|moved|want|need|would|will|live))\b/i.test(t)) return false;
  return /[\d,\n]/.test(t) || t.split(/\s+/).length > 2;
}
/** The changes of a decision that would store something as an address which is none. */
export const notAddresses = d => listOf(d).flatMap(x => Object.entries(x?.args ?? {}).filter(([k, v]) => /(^|_)address$/i.test(k) && typeof v !== "object" && !isAddress(v)).map(([arg, value]) => ({ tool: x.tool, arg, value })));

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen"];
// Sentence by sentence: one message can hold a request in time and a late one, and "exceeds" can be about an amount.
const sentences = d => String(d?.explanation ?? "").split(/[.;]\s+/);
const saysLate = s => /outside|exceed|\bpast\b|late\b|expired|beyond|no longer|not (made |reported |sent )?within|(more|later|longer) than|\bdays later/i.test(s) && /\b(days?|hours?|window|deadline|time|period|late)\b/i.test(s) && !/\b(is|was|are|were)( still)? within\b|\bin time\b/i.test(s);
const citedRules = (d, rules) => rules.filter(r => (d?.rules ?? []).map(String).includes(String(r.id)));
/**
 * What a refusal says is not there (a photo, a receipt), though a cited rule says to ask the customer for it: ["photo: ..."]. [] when no cited rule asks
 * for it, when the facts say it was given, or when the refusal is also for being late.
 */
export function unaskedProof(d, rules, facts, factList) {
  if (sentences(d).some(saysLate)) return [];
  const asks = citedRules(d, rules).map(r => String(r.text).toLowerCase()).filter(x => /\bask(s|ed)?\b[^.;]*\b(for|them|customer)\b/.test(x) && !/\b(never|not) ask/.test(x)), said = String(d?.explanation ?? "").toLowerCase();
  const gone = w => new RegExp(`\\b(no|without|not|missing|lacks?|requires?|needs?)\\b[^.;]*\\b${w}|\\b${w}[^.;]*\\b(not|missing|required)\\b`).test(said);
  return factList.filter(f => f.type === "boolean" && !facts?.[f.name] && /^has_|provided|attached|given|sent|included|supplied|shown/.test(f.name)).flatMap(f => {
    const word = f.name.split("_").find(w => w.length > 3 && !/^(provided|attached|given|sent|included|supplied|shown|item|items|missing|spoiled|damaged|broken|customer|order|ticket)$/.test(w) && gone(w) && asks.some(a => a.includes(w)));
    return word ? [`${word}: ${f.description ?? ""}`.slice(0, 160)] : []; });
}
/** A refusal because the customer would like something else (cash, not credit) than what a cited rule gives them: their wish does not take that away. */
export function refusedForWish(d, rules) {
  const what = /credit|refund|voucher|exchange|replace/i;
  return !sentences(d).some(saysLate) && sentences(d).some(s => /\b(rather|instead of|prefer\w*)\b/i.test(s) && what.test(s)) && citedRules(d, rules).some(r => what.test(r.text));
}
/**
 * A refusal "because the time for it is over" that the dates do not bear out: [{ rule, limit, date }] for each time limit of the cited rules that has
 * not run out, counted from a date in the records or facts. [] when the refusal has another reason, when a limit has run out, or when no date is known.
 */
export function untrueLateness(d, rules, facts, records = []) {
  if (!sentences(d).some(saysLate)) return [];
  const now = Date.parse(facts?.virtual_now ?? ""); if (!Number.isFinite(now)) return [];
  const dates = [], walk = (x, k = "") => { if (x && typeof x === "object") for (const [n, v] of Object.entries(x)) walk(v, Array.isArray(x) ? k : n); else if (typeof x === "string" && /^\d{4}-\d\d-\d\d/.test(x) && Number.isFinite(Date.parse(x))) dates.push([k.toLowerCase(), x]); };
  for (const r of records) if (!r.error && r.tool !== "earlier_cases") walk(r.result); if (!dates.length) walk(facts);
  const found = [], cited = citedRules(d, rules);
  for (const r of cited) for (const m of String(r.text).matchAll(/\b(?:within|after|over|older than|more than|later than)\s+(\d+|[a-z]+)[ -](?:calendar )?(day|hour)s?\b(?:\s+(?:of|after|from|since)\s+(?:the |its |their )?(\p{L}+))?/giu)) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : SMALL.indexOf(m[1].toLowerCase()); if (n < 0) continue;
    const stem = (m[3] ?? "delivery").toLowerCase().slice(0, 6), own = dates.filter(([k]) => k.includes(stem)); if (!own.length) continue;
    const left = ([, v]) => /^day/i.test(m[2]) ? Math.round((Date.parse(facts.virtual_now.slice(0, 10)) - Date.parse(v.slice(0, 10))) / 864e5) <= n : (now - Date.parse(v)) / 36e5 <= n;
    if (!own.every(left)) return [];
    found.push({ rule: r.id, limit: `${n} ${m[2].toLowerCase()}s`, date: own[0][1] });
  }
  return found;
}
