// Many customers write the same sentence. A model reads it once; after that plain code fills in the next customer's own values.
// A reading is reused only for the same message with records of the same form, and only when every fact in it is either found in the
// records (then it is taken from the same place in the new records) or comes from the words alone. Anything else is read by a model again.
const DATED = /\b(days?|hours?|within|before|after|cut.?off|window|late|early|deadline|since|elapsed|expired?|today|week)\b/i;
const plain = t => String(t).toLowerCase();
const MONEY = /cents|amount|price|total|paid|fee|charge|cost|refund|credit/i;

/** The ids of the case itself, longest first, so that "LRO-1" in a text is recognised before "LR-1". */
export const ownIds = payload => [...new Set(Object.values(payload ?? {}).filter(v => typeof v === "string" && v.length > 2))].sort((a, b) => b.length - a.length);
const mask = (text, ids) => { let s = String(text); ids.forEach((id, i) => { s = s.split(id).join(`\u0001${i}\u0001`); }); return s; };

/** What two cases must have in common: the message, and the records with their digits and own ids taken out. Zero and "not zero" stay apart. */
export function formOf(ctx, kind, words) {
  const ids = ownIds(ctx.payload);
  const form = o => Array.isArray(o) ? o.map(form) : o && typeof o === "object" ? Object.fromEntries(Object.keys(o).sort().map(k => [k, form(o[k])])) : typeof o === "number" ? (o === 0 ? 0 : o < 0 ? "-n" : "n") : typeof o === "string" ? mask(o, ids).replace(/\d+/g, "#") : o;
  return JSON.stringify([kind, Object.keys(ctx.payload ?? {}).sort(), mask(words, ids), [...ctx.records].map(r => [r.tool, Object.keys(r.args ?? {}).sort(), r.error ? "error" : form(r.result)]).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)]);
}

/** Every place in the case where a value stands: "payload.order_id", "orders_get.order.total", "orders_get.order.lines.0.price". */
function places(ctx) {
  const out = new Map(), walk = (o, path) => { if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`); else if (o !== null && o !== undefined && o !== "") out.set(path, o); };
  walk(ctx.payload ?? {}, "payload"); for (const r of ctx.records) if (!r.error) walk(r.result, `${r.tool}(${Object.keys(r.args ?? {}).sort().join()})`);
  return out;
}

// What else a fact could have held: when none of it changes the decision, the fact does not matter to this form of case.
const others = f => f.type === "boolean" ? [true, false, null] : f.values ? [...f.values, null] : /^(integer|number)$/.test(f.type) ? [null, 0, 1, 1e9] : [null, "1970-01-01T00:00:00Z", "2999-12-31T00:00:00Z"];
/**
 * How each fact of a finished reading is found again, or null when the reading holds something that cannot be found again.
 * decide (optional) is the released code's answer to a set of facts: a week or cut-off the model worked out is no obstacle when the answer is the same without it.
 */
export function learn(facts, defs, ctx, words, decide = null) {
  const base = decide?.(facts), idle = f => base != null && others(f).every(v => decide({ ...facts, [f.name]: v }) === base);
  const doubtful = defs.filter(f => facts[f.name] != null && !findAgain({ [f.name]: facts[f.name] }, [f], ctx, words));
  if (!doubtful.length) return findAgain(facts, defs, ctx, words);
  if (!doubtful.every(idle)) return null;
  const without = { ...facts, ...Object.fromEntries(doubtful.map(f => [f.name, null])) };
  return decide(without) === base ? findAgain(without, defs, ctx, words) : null;
}
function findAgain(facts, defs, ctx, words) {
  const at = places(ctx), how = {};
  for (const f of defs) {
    const v = facts[f.name];
    if (v === null || v === undefined || Array.isArray(v) && !v.length) { how[f.name] = { is: v ?? null }; continue; }
    if (typeof v === "object") return null;
    if (typeof v === "boolean") { if (DATED.test(`${f.name.replace(/_/g, " ")} ${f.description ?? ""}`)) return null; how[f.name] = { is: v }; continue; } // it may depend on today's date
    const from = [...at].filter(([, x]) => x === v || typeof v === "number" && MONEY.test(f.name) && typeof x === "string" && /^\d+\.\d\d$/.test(x) && Math.round(Number(x) * 100) === v).map(([p]) => p);
    if (typeof v === "number" && !MONEY.test(f.name)) { if (DATED.test(f.name.replace(/_/g, " ")) && !new RegExp(`\\b${v}\\b`).test(words)) return null; how[f.name] = { is: v }; continue; }
    if (f.values?.some(x => /day$/i.test(x)) && !plain(words).includes(plain(v))) return null; // a weekday read off a date
    if (f.values?.includes(v)) { how[f.name] = { is: v }; continue; }
    if (from.length && (typeof v === "number" || String(v).length > 3)) { how[f.name] = { from, cents: typeof v === "number" }; continue; }
    if (typeof v === "number" ? v !== 0 : /\d/.test(v) && !String(words).includes(v)) return null; // worked out by the model: a week number, a cut-off, a sum
    how[f.name] = { is: v };
  }
  return how;
}

/** The facts of a new case from a learned reading, or null when the places do not agree any more. */
export function recall(how, ctx, virtualNow) {
  const at = places(ctx), facts = {};
  for (const [name, h] of Object.entries(how)) {
    if (!h.from) { facts[name] = h.is; continue; }
    const vs = [...new Set(h.from.map(p => at.get(p)).map(x => h.cents && typeof x === "string" ? Math.round(Number(x) * 100) : x))];
    if (vs.length !== 1 || vs[0] === undefined || Number.isNaN(vs[0])) return null;
    facts[name] = vs[0];
  }
  return { ...facts, virtual_now: virtualNow };
}

/** A decision and a plan that change nothing (a question, a refusal, a hand-off) with this case's ids in place of the first one's, or null when they hold other particulars. */
export function talkOf(d, p, ctx, fixed) {
  const ids = ownIds(ctx.payload), s = mask(JSON.stringify([d, p]), ids), plain = String(fixed);
  const rest = s.replace(/\u0001\d+\u0001/g, " ").match(/\d[\d.,:/-]*\d|\d/g) ?? [];
  if (rest.some(n => !plain.includes(n))) return null;
  // Somebody else's name or address must never reach another customer.
  for (const [path, v] of places(ctx)) if (typeof v === "string" && !path.startsWith("payload") && /name|email|phone|address|customer|member|client/i.test(path) && v.length > 2 && !ids.includes(v) && s.includes(v)) return null;
  return s;
}
export function talkFor(saved, ctx) {
  const ids = ownIds(ctx.payload); let s = saved;
  ids.forEach((id, i) => { s = s.split(`\u0001${i}\u0001`).join(id); });
  try { return JSON.parse(s); } catch { return null; }
}
