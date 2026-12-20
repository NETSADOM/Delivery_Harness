// Stage loop for a generic product: implement (builder), examine (examiner), gate, mutation.
// - The BUILDER (route "main") writes decide.mjs from the mold only.
// - The EXAMINER (route "alt": a different model) writes checks from the mold only. Checks are stored in the
//   checks repository, which the builder's inputs never include; on a failure the builder is told only which
//   rule ids failed, never the check's facts or expected values.
// - The GATE releases generated code only when every check passes; money checks run 3 times.
// - MUTATION planting: small bugs in the generated code; the record shows which the checks caught.
import { llmCall, trace, ledger, sha } from "../infra.mjs";
import { shapeProblems, compareActions, listOf, isPayout, paidOut, isMergeTool } from "./actions.mjs";
import { EARLIER, approvalRoutes, groupApprovals, withGroupApprovals } from "./mold.mjs";

const FIELDS = `decide(f, P) returns an object:
{ "outcome": the domain action as one word or snake_case (e.g. "cancel", "refund", "freeze", "decline", "handoff", "ask_customer"),
  "rules": [rule ids applied],
  "money": [{"kind": "refund|credit|charge|fee|...", "amount_cents": positive integer}],   // each money movement, BEFORE approval; amounts are positive, the kind says the direction.
      // A fee TAKEN FROM a refund is not listed: the refund is the amount actually paid out, after the fee. A fee the customer pays on its own is kind "fee". No zero amounts.
  "actions": [{"tool": "name from mold.actions", "args": {...}, "after_approval": boolean}],   // every change to the client's records the rules call for
      // (book, cancel, reschedule, freeze, reserve...), with EXACT argument values. [] when none. Money goes in "money", never here. Replies, notes
      // and ticket status are written by the app, never here. No actions on a handoff or ask_customer. Leave out idempotency keys.
      // after_approval: true when the action must wait for the approval; false only when a rule says it happens regardless.
  "needs_approval": boolean,   // true when a rule says a named person must approve first, whatever the reason (an amount, a kind of customer). The money and actions that wait for the yes are still listed, and handoff stays false
  "handoff": boolean,          // true when the case must go to a person with no decision, also when a rule words it as "a person calls them" or "the team handles it"; needs_approval is then false
  "ask_customer": boolean,     // true when information is missing and the customer must be asked
  "explanation": short string naming the rules }`;

/** How a rule with a limit reads when nobody said what happens past it. Builder, examiner and agent share it, so they do not each guess. */
export const PAST_LIMIT = `A rule that allows something up to a limit or cut-off refuses it past that point unless that rule or another says what happens then ("applies to the following week" is no refusal: the change is made for that week): outcome "decline", no action, no money, no hand-off and no question (the app tells the customer why). When a rule does send such a case to a person or a team, hand it off. A cut-off for changing a delivery that is still to come says nothing about a complaint on what was delivered already (missing, spoiled, wrong): such a complaint is never refused because of it.`;

const moldForBuild = m => JSON.stringify({ product: m.product, purpose: m.purpose, params: m.params, rules: m.rules.map(r => ({ id: r.id, text: r.text, params: r.params })),
  approval: m.approval, handoff: m.handoff, missing_info: m.missing_info, facts: m.facts, actions: m.actions ?? [], kinds: m.kinds, effective: m.effective ?? [] }, null, 1);

export async function implement(mold, { orderId, product, feedback = null, avoid = null, base = null }) {
  const sys = `You are the builder. Write ONE JavaScript ES module, no imports, no I/O, no Date.now()/Math.random(): pure functions only.
Export: "export const PARAMS = {...}" (copy the mold params) and "export function decide(f, P = PARAMS)".
f holds ONLY the facts listed in mold.facts plus f.virtual_now: read no other field of f (the gate rejects code that does).
If f.handoff_trigger is true, hand off before anything else. decide() is called for CASES only (tickets, requests): rules about
scheduled jobs, summaries, retries, webhooks, duplicates, channels and reply wording are carried out by the app, so ignore them here.
Thresholds, fees and windows come from P (the params), never from f. Any fact may be null/undefined: treat unknown safely; if a fact needed to identify the case is missing,
set ask_customer). Dates are ISO strings; compute differences in DAYS with Date.parse on the date part (UTC), and use f.virtual_now as "today". When a
rule has a time of day, hours or a cut-off, compare full timestamps with f.virtual_now instead, never only the dates (exactly at the cut-off is in time
unless a rule says otherwise); if a rule names a weekday and an hour and no fact holds the cut-off itself, compute it from the delivery or due date.
f.virtual_now is the moment the customer wrote. ${PAST_LIMIT}
Apply hand-off rules before any money rule. If a money rule applies but an amount fact it needs is null, move no money
and set handoff (a person works the amount out); never move 0 or a guessed amount. When a rule adds several amounts together and one of them is null, that is the same: hand off, never pay only the part that is known. If an action applies but a required argument is
unknown, take no action and set ask_customer (the customer can tell us) or handoff. When a rule chooses among records (e.g. the earliest
free slot), filter and sort the list fact in code by the rule, and break ties by time, then id. Money is integer cents; round half up only where a rule divides. ${FIELDS}
If mold.effective lists dated parameter changes, apply the params in force at f.opened_at (or f.virtual_now) and only to cases they cover.
Reply with the module source only, inside one \`\`\`js block.`;
  const start = base?.source ? `\n\nThis is a CHANGE to released code that passed its checks under the earlier rules. Start from that code, change only what the changed rules (${base.changed || "see the mold"}) and params call for, and return the whole module:\n\`\`\`js\n${base.source}\n\`\`\`` : "";
  const user = `MOLD:\n${moldForBuild(mold)}${start}${feedback ? `\n\nThe gate reported failing rules: ${feedback}. Re-read those rules' exact numbers and boundaries and fix decide().` : ""}`;
  const r = await llmCall(sys, user, { ref: orderId, product, stage: "implement", json: false, maxTokens: 8000, prefer: "strong", avoid, budgetMs: 150000, timeoutMs: 120000 });
  if (!r) return null;
  const m = r.content.match(/```(?:js|javascript|mjs)?\s*([\s\S]*?)```/);
  return { source: (m ? m[1] : r.content).trim(), model: r.model };
}

const JUDGED = ["needs_approval", "handoff", "ask_customer", "money_total_cents", "payout_cents", "actions"];
/**
 * What a check expects, in the one form judge() reads. Examiners often copy decide()'s own shape ("money": [...]); left as it
 * was, that amount was never compared with anything, and code that paid nobody passed. A list says what is paid out; the fee is separate.
 */
/** Money back to the card and store credit are not the same promise: "refund", "credit", or null when the kind says neither. */
const paidAs = k => /credit|voucher|wallet/i.test(String(k)) ? "credit" : /refund|card|reimburs|cash|money.?back/i.test(String(k)) ? "refund" : null;
const kindsPaid = money => { const ks = (money ?? []).filter(m => isPayout(m) && Math.abs(Number(m?.amount_cents)) > 0).map(m => paidAs(m.kind)); return ks.length && ks.every(Boolean) ? [...new Set(ks)].sort().join("+") : undefined; };
export function readExpect(e) {
  const x = { ...e };
  if (Array.isArray(x.money)) {
    const as = kindsPaid(x.money); if (as) x.paid_as = as;
    const sum = xs => xs.reduce((s, m) => s + Math.abs(Number(m?.amount_cents) || 0), 0);
    x.payout_cents = sum(x.money.filter(isPayout)); const fees = sum(x.money.filter(m => !isPayout(m)));
    if (fees && !x.payout_cents) x.fee_cents = fees; // a fee beside a payout is ambiguous (already taken off, or not): the payout is what counts
  }
  delete x.money;
  return x;
}
/** Examiners rename facts. A rename with one possible meaning is put right; anything else stays and the check is set aside as off-schema. */
function fixFactNames(facts, declared, names) {
  for (const [k, v] of Object.entries(facts)) {
    if (names.has(k)) continue;
    const sameValues = declared.filter(f => f.values?.includes(v)), near = declared.filter(f => f.name.endsWith(`_${k}`) || k.endsWith(`_${f.name}`));
    const hit = sameValues.length === 1 ? sameValues[0] : near.length === 1 ? near[0] : null;
    if (!hit || facts[hit.name] != null && facts[hit.name] !== v) continue;
    facts[hit.name] = v; delete facts[k];
  }
}

/**
 * The live app always knows whose case it is and whether a hand-off trigger is present. A check that leaves those out tests the
 * missing-information rule by accident, so right code fails it: they are filled in, except where the check is about missing information.
 */
export function completeCase(c, declared) {
  if (c.expect.ask_customer !== true) for (const f of declared) if (!(f.name in c.facts) && !f.values && f.type === "string" && /(^|_)(id|email)$|^\w+_name$/.test(f.name)) (c.filled ??= []).push(f.name), c.facts[f.name] = /email$/.test(f.name) ? "case@example.com" : /name$/.test(f.name) ? "Sample" : "ID-1";
  if (declared.some(f => f.name === "handoff_trigger") && !("handoff_trigger" in c.facts)) c.facts.handoff_trigger = c.expect.handoff === true && Object.entries(c.facts).some(([k, v]) => v === true && declared.some(f => f.name === k));
}

/** What makes a check unreal: the app always knows the current moment, and always reads records as objects. */
export function unreal(c, declared) {
  const bad = [];
  if (!c.facts.virtual_now && declared.some(f => f.type === "date" && c.facts[f.name])) bad.push("virtual_now missing beside a date");
  for (const f of declared) if (f.type === "list" && /\w_id\b|fields|each item/i.test(f.description ?? "") && Array.isArray(c.facts[f.name]) && c.facts[f.name].some(x => typeof x !== "object")) bad.push(`${f.name} must hold objects with the described fields`);
  return bad;
}

/** The examiner, asked again (once, with the reason) when its answer left too few usable checks: releasing on an empty check set proves nothing. */
export async function examine(mold, opts) {
  const a = await examineOnce(mold, opts);
  const enough = opts.only || opts.rules ? true : a.cases.length >= Math.max(1, 2 * a.offSchema.length);
  // Two or three checks in all prove little: a thin set is asked for once more, and both are kept.
  if (enough && !opts.only && !opts.rules && !opts.focus && a.cases.length && a.cases.length < Math.min(12, 2 * mold.rules.length)) {
    trace(opts.orderId, "checks.too_few", { usable: a.cases.length });
    const b = await examineOnce(mold, { ...opts, problem: `A first set had only ${a.cases.length} cases. Write at least two per rule, also cases where two rules meet (for example a payment that also needs an approval for another reason).` });
    return { ...a, cases: [...a.cases, ...b.cases.filter(c => !a.cases.some(x => JSON.stringify([x.facts, x.expect]) === JSON.stringify([c.facts, c.expect]))).map((c, i) => ({ ...c, id: `b${i + 1}` }))], offSchema: [...a.offSchema, ...b.offSchema] };
  }
  if (enough) return a;
  const unknown = [...new Set(a.offSchema.flatMap(o => o.unknown))].slice(0, 12);
  trace(opts.orderId, "checks.examine_again", { usable: a.cases.length, off_schema: a.offSchema.length, unknown });
  const b = await examineOnce(mold, { ...opts, problem: unknown.length ? `Your last cases could not be used: ${unknown.join(", ")}: not declared or not complete. The ONLY fact names allowed are: ${mold.facts.map(f => f.name).join(", ")}, virtual_now.` : "Your last answer had no usable cases." });
  return b.cases.length > a.cases.length ? b : a;
}
async function examineOnce(mold, { orderId, product, focus = null, only = null, rules = null, problem = null }) {
  const sys = `You are the examiner. You did NOT write the code. From the client's rules only, write test cases for a function decide(facts)
whose output is described below. For EVERY rule write at least 2 cases, including the exact boundary (e.g. exactly the limit, one cent
above; day N inside, day N+1 outside; for a cut-off time, exactly at it and one minute after it). Use ONLY the fact names in mold.facts (exact spelling; enum facts only with their listed values) and give EVERY fact the request would have in real life, null for those that do not apply to it, plus who
the case is about (ids, email) unless the case tests missing information,
including amounts in integer cents; give "virtual_now" (the moment the customer wrote, a full ISO date-time) in EVERY case that has a date. Items of a "list" fact are objects with
the fields its description names, never bare ids. ${PAST_LIMIT} Work the arithmetic out in "why" BEFORE you
write "expect", and make "expect" agree with it. "money_total_cents" is the positive sum of amount_cents: give it in EVERY case whose
money the rules settle, 0 when no money moves (a cancellation that also earns a refund expects both the action and the money).
For every case that pays, also give "money": [{"kind": "refund" when it goes back to the card, "credit" when it is store credit, "amount_cents": n}].
Only assert what the rules determine. decide() sees CASES only: write no checks for rules about scheduled jobs, summaries,
retries, webhooks, duplicates, channels or reply wording. Params (thresholds, fees, windows) are not facts. ${FIELDS}
CHECK THE ACTION, not only the money: for every tool in mold.actions that a rule leads to, write at least one case where it must happen,
with "actions" listing every expected action and the argument values the rule and facts determine (leave out arguments they do not), and at
least one near-miss where it must NOT happen ("actions": []). Give "actions" in every case whose actions the rules settle. When a rule
chooses one record among several, give at least three candidates, with the right one NOT first, including a tempting wrong one.
Return {"cases": [{"id": "c1", "rule": "R..", "facts": {...}, "why": "the rule arithmetic with the actual dates and amounts, under 40 words", "expect": {"outcome"?: "...", "needs_approval"?: bool, "handoff"?: bool,
"ask_customer"?: bool, "money_total_cents": integer, "actions"?: [{"tool": "...", "args": {...}}]}}]}. At most 20 cases, compact JSON. ${focus ? `Focus on rules: ${focus}.` : ""}${only ? `Write ONLY cases where these actions happen, and near-misses for them: ${only.join(", ")}. Skip an action no rule leads to; return {"cases": []} if none apply.` : ""}${rules ? `Write ONLY cases for these rules, at least two for each: ${rules.join(", ")}. Leave out a rule decide() cannot show.` : ""}${problem ? `\n${problem}` : ""}`;
  const r = await llmCall(sys, `MOLD:\n${moldForBuild(mold)}`, { ref: orderId, product, stage: "evaluate.examine", prefer: "examiner", maxTokens: 8000, budgetMs: 150000, timeoutMs: 120000, partial: true });
  const names = new Set([...mold.facts.map(f => f.name), "virtual_now", "opened_at"]);
  // A check that states nothing the gate reads would pass whatever the code does: it is not a check.
  const all = (r?.parsed?.cases ?? []).filter(c => c && c.facts && c.expect).map(c => ({ ...c, expect: readExpect(c.expect) })).filter(c => Object.keys(c.expect).some(k => JUDGED.includes(k)));
  // The kind of payment is judged only when the client's rules speak of it; elsewhere it is a choice of words.
  const says = { refund: mold.rules.some(r => /refund|card|reimburs/i.test(r.text)), credit: mold.rules.some(r => /credit|voucher/i.test(r.text)) }; for (const c of all) if (c.expect.paid_as && !c.expect.paid_as.split("+").every(k => says[k])) delete c.expect.paid_as;
  // An approval is not a hand-off: a check that mixes the two up is put right, as the description of decide() says.
  const asks = new Set(approvalRoutes(mold).map(r => r.rule)); for (const c of all) if (c.expect.handoff === true && (c.expect.needs_approval === true || asks.has(String(c.rule)) && !mold.handoff?.triggers?.length)) { c.expect.handoff = false; c.expect.needs_approval = true; }
  for (const c of all) { fixFactNames(c.facts, mold.facts, names); completeCase(c, mold.facts); }
  const incomplete = [];
  // A check that uses a fact the mold does not have tests something the app can never be given: drop it, and say so.
  // Examiners sometimes put a parameter (e.g. the fee) among the facts: the app passes params separately, so strip those.
  for (const c of all) for (const k of Object.keys(c.facts)) if (!names.has(k) && k in (mold.params ?? {})) delete c.facts[k];
  const cases = all.filter(c => Object.keys(c.facts).every(k => names.has(k)));
  // A check the app could never meet: dates without the current moment, or records given as bare names. Right code fails those.
  for (const c of [...cases]) { const bad = unreal(c, mold.facts); if (bad.length) { cases.splice(cases.indexOf(c), 1); incomplete.push({ id: c.id, unknown: bad }); } }
  const offSchema = all.filter(c => !cases.includes(c) && !incomplete.some(x => x.id === c.id)).map(c => ({ id: c.id, unknown: Object.keys(c.facts).filter(k => !names.has(k)) }));
  offSchema.push(...incomplete);
  // The same for an expected action the client has no tool (or argument) for.
  const good = cases.filter(c => { if (c.expect.actions === undefined) return true;
    if (!Array.isArray(c.expect.actions)) { delete c.expect.actions; return Object.keys(c.expect).some(k => k !== "outcome"); }
    const bad = shapeProblems(c.expect.actions, mold.actions ?? []).filter(b => !/ is missing /.test(b));
    if (bad.length) offSchema.push({ id: c.id, unknown: bad }); return !bad.length; });
  return { cases: good, offSchema, model: r?.model ?? null };
}

/** Static check: the code may read only the mold's facts (and virtual_now / opened_at) from f. */
export function undeclaredFacts(source, mold) {
  const names = new Set([...mold.facts.map(f => f.name), "virtual_now", "opened_at"]);
  const used = new Set([...source.matchAll(/\bf\??\.([A-Za-z_]\w*)/g)].map(m => m[1]).concat([...source.matchAll(/\bf\[\s*["'`](\w+)["'`]\s*\]/g)].map(m => m[1])));
  return [...used].filter(n => !names.has(n));
}

/** Load generated source as a module, without touching the disk. */
async function loadBare(source) {
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${sha(source)}`);
}
/** The released code as the app runs it: with a mold, its answers are settled (see settle). Gate, planted bugs and live traffic all use this one. */
export const load = async (source, mold = null) => { const mod = await loadBare(source); return mold ? settle(mod, mold) : mod; };

/**
 * What every decision of the code goes through, whoever wrote it:
 * - "this needs an approval" without saying for what: the same code says what is due without that circumstance, and the approval holds it;
 * - a payment above the client's limit waits for the approval, also when the code forgot the limit;
 * - what is due to a group of customers whose rule wants an approval waits for it, also when the code forgot that rule;
 * - store credit that no rule speaks of, where the rules refund to the card (or the other way round), is paid the way the rules say.
 * d.due names the rules that settled what is due, without the approval rules added here.
 */
export function settle(mod, mold) {
  if (typeof mod?.decide !== "function") return mod;
  const asks = new Set(approvalRoutes(mold).map(r => r.rule)), says = k => (mold.rules ?? []).some(r => (k === "credit" ? /credit|voucher/i : /refund|card|reimburs/i).test(r.text)), limit = mold.approval?.limit_cents ?? null;
  const flags = (mold.facts ?? []).filter(f => f.type === "boolean" && f.name !== "handoff_trigger").map(f => f.name), norm = x => String(x).toLowerCase().replace(/[^a-z0-9]/g, ""), kinds = (mold.approval?.applies_to ?? []).map(norm).filter(Boolean);
  const groups = groupApprovals(mold);
  const decide = (f, P) => {
    const run = x => P ? mod.decide(x, P) : mod.decide(x);
    let d = run(f); if (!d || typeof d !== "object") return d;
    let due = (d.rules ?? []).map(String);
    if (due.length && due.every(r => asks.has(r)) && !d.ask_customer && (d.handoff || d.needs_approval) && !listOf(d).length && !paidOut(d)) for (const n of flags.filter(n => f?.[n] === true)) {
      let alt = null; try { alt = run({ ...structuredClone(f), [n]: false }); } catch { continue; }
      if (!alt || alt.handoff || alt.ask_customer || !paidOut(alt) && !listOf(alt).length) continue;
      const own = due; due = (alt.rules ?? []).map(String); d = { ...alt, needs_approval: true, rules: [...new Set([...own, ...due])], actions: listOf(alt).map(x => ({ ...x, after_approval: true })) }; break;
    }
    if (Array.isArray(d.money)) d = { ...d, money: d.money.map(m => { const k = isPayout(m) ? paidAs(m.kind) : null, other = k === "credit" ? "refund" : "credit"; return k && !says(k) && says(other) ? { ...m, kind: other } : m; }) };
    if (limit != null && !d.handoff && !d.ask_customer && !d.needs_approval) {
      const sum = (d.money ?? []).filter(m => isPayout(m) && (!kinds.length || kinds.some(k => norm(m.kind).includes(k) || k.includes(norm(m.kind))))).reduce((a, m) => a + Math.abs(Number(m.amount_cents) || 0), 0);
      if (mold.approval.inclusive ? sum >= limit && sum > 0 : sum > limit) d = { ...d, needs_approval: true, rules: [...new Set([...(d.rules ?? []), ...(mold.approval.rule ? [mold.approval.rule] : [])])] };
    }
    return { ...withGroupApprovals(d, groups, f), due };
  };
  return { ...mod, decide, PARAMS: mod.PARAMS };
}

const total = d => (d?.money ?? []).reduce((s, x) => s + Math.abs(Number(x.amount_cents) || 0), 0);
function judge(c, d, catalog) {
  const e = c.expect, bad = [];
  if (!d || typeof d !== "object") return ["no decision"];
  const acts = listOf(d);
  // Always: only the client's own actions, with their own arguments, and none on a hand-off or a question to the customer.
  bad.push(...shapeProblems(acts, catalog));
  if ((d.handoff || d.ask_customer) && acts.length) bad.push("acts on a case it hands off or asks about");
  if (e.actions !== undefined) bad.push(...compareActions(e.actions, acts));
  // A case handed to a person has nothing to approve, whatever the check says about it.
  for (const k of ["needs_approval", "handoff", "ask_customer"]) if (!(k === "needs_approval" && e.handoff && d.handoff) && e[k] !== undefined && !!d[k] !== !!e[k]) bad.push(`${k} ${!!d[k]} != ${!!e[k]}`);
  // A fee already taken off a refund may or may not be listed beside it: what is paid out has to be right either way.
  if (e.money_total_cents !== undefined && ![total(d), paidOut(d) || total(d)].includes(Math.abs(Number(e.money_total_cents)))) bad.push(`money ${total(d)} != ${e.money_total_cents}`);
  if (e.payout_cents !== undefined && paidOut(d) !== e.payout_cents) bad.push(`paid out ${paidOut(d)} != ${e.payout_cents}`);
  if (e.paid_as && kindsPaid(d.money) && kindsPaid(d.money) !== e.paid_as) bad.push(`paid as ${kindsPaid(d.money)} != ${e.paid_as}`);
  if (e.fee_cents !== undefined && total(d) - paidOut(d) !== e.fee_cents) bad.push(`fee ${total(d) - paidOut(d)} != ${e.fee_cents}`);
  return bad;
}

const shapeOf = (decided, catalog) => { try { return shapeProblems(listOf(JSON.parse(decided)), catalog).map(s => s.replace(/=.* is not one of/, " is not one of")); } catch { return []; } };

/** Run every check; money and action checks 3 times (a decision that changes between runs fails). */
export function runChecks(mod, cases, P, catalog = []) {
  const results = [];
  for (const c of cases) {
    const reps = c.expect.money_total_cents !== undefined || c.expect.payout_cents !== undefined || c.expect.actions !== undefined ? 3 : 1;
    let bad = [], first = null;
    for (let i = 0; i < reps; i++) {
      let d; try { d = P ? mod.decide(structuredClone(c.facts), P) : mod.decide(structuredClone(c.facts)); } catch (e) { bad = [`threw ${e.message}`]; break; }
      if (i === 0) first = JSON.stringify(d); else if (JSON.stringify(d) !== first) { bad = ["different result on a repeat"]; break; }
      bad = judge(c, d, catalog); if (bad.length) break;
    }
    const shape = shapeOf(first, catalog);
    results.push({ id: c.id, rule: c.rule, runs: reps, pass: bad.length === 0, why: bad.join("; "), ...(shape.length ? { shape } : {}) });
  }
  return { pass: results.every(r => r.pass), passed: results.filter(r => r.pass).length, total: results.length, results };
}

/**
 * A failing check is either a code bug or an examiner mistake. A third reading (rules + facts + both answers, no code, no
 * other checks) says which. Checks it rules wrong are set aside and recorded; the rest go back to the builder as rule ids.
 */
export async function adjudicate(mold, failing, mod, P, { orderId, product }) {
  if (!failing.length) return [];
  const items = failing.slice(0, 12).map(c => { let d; try { d = mod.decide(structuredClone(c.facts), P ?? undefined); } catch (e) { d = { error: e.message }; }
    return { id: c.id, rule: c.rule, facts: c.facts, check_expects: c.expect, check_why: c.why ?? "", code_gave: { needs_approval: d?.needs_approval, handoff: d?.handoff, ask_customer: d?.ask_customer, money_total_cents: total(d), actions: listOf(d), rules: d?.rules } }; });
  const r = await llmCall(`You referee between a test and the code it tests, using ONLY the client's rules and params. For each item decide whose
answer the rules support: "check" (the check is right, the code is wrong), "code" (the check misreads the rules), or "unclear". Work the
arithmetic out. Return {"verdicts": [{"id": "...", "right": "check|code|unclear", "why": "short"}]}.`,
    `Rules:\n${mold.rules.map(x => `${x.id}: ${x.text}`).join("\n")}\nParams: ${JSON.stringify(mold.params)}\nApproval: ${JSON.stringify(mold.approval)}\n\nItems:\n${JSON.stringify(items, null, 1)}`,
    { ref: orderId, product, stage: "evaluate.adjudicate", maxTokens: 4000, prefer: "strong", budgetMs: 90000, timeoutMs: 80000 });
  return (r?.parsed?.verdicts ?? []).filter(v => v?.id && v.right === "code").map(v => ({ id: String(v.id), why: v.why ?? "" }));
}

/** Which of the client's actions at least one check expects to happen. */
export const actionCoverage = (cases, catalog) => { const hit = new Set(cases.flatMap(c => (c.expect.actions ?? []).map(a => a.tool))); return { checked: catalog.map(c => c.tool).filter(t => hit.has(t)), unchecked: catalog.map(c => c.tool).filter(t => !hit.has(t)) }; };

/** Wrong actions planted in whatever the code decides: none taken, another tool, a wrong argument, done twice. */
const ACTION_BUGS = {
  "action left out": as => as.slice(1),
  "wrong action": (as, cat) => { const other = cat.find(c => c.tool !== as[0].tool); return other ? [{ ...as[0], tool: other.tool }, ...as.slice(1)] : null; },
  "wrong argument": as => { const k = Object.keys(as[0].args ?? {}).at(-1); return k ? [{ ...as[0], args: { ...as[0].args, [k]: "planted-wrong-value" } }, ...as.slice(1)] : null; },
  "action done twice": as => [as[0], ...as]
};

/** Wrong money planted the same way: not paid, paid a cent too much. */
const MONEY_BUGS = {
  "money left out": () => [],
  "wrong amount": ms => [{ ...ms[0], amount_cents: Number(ms[0].amount_cents) + 1 }, ...ms.slice(1)]
};

/** Plant small bugs; a check set that catches none of them is weak. */
export async function mutate(source, cases, catalog = [], mold = null) {
  const ops = [[/>=/, ">"], [/<=/, "<"], [/ > /, " >= "], [/ < /, " <= "], [/ \+ /, " - "], [/&&/, "||"], [/\b(\d{2,})\b/, m => String(Number(m) + 1)], [/true/, "false"]];
  const out = [];
  for (const [re, rep] of ops) {
    if (!re.test(source)) continue;
    const mutant = source.replace(re, rep);
    let caught;
    try { caught = !runChecks(await load(mutant, mold), cases, undefined, catalog).pass; } catch { caught = true; }
    out.push({ mutation: `${re.source} -> ${typeof rep === "string" ? rep : "n+1"}`, caught });
  }
  // One planted bug per kind and per action tool the code uses in these cases. The argument check compares values only, so a planted
  // value that breaks an enum is also caught by shape: that counts, because the gate would stop it.
  const mod = await load(source, mold);
  const used = new Set(cases.flatMap(c => { try { return listOf(mod.decide(structuredClone(c.facts))).map(a => a.tool); } catch { return []; } }));
  for (const tool of used) for (const [name, bug] of Object.entries(ACTION_BUGS)) {
    let applied = false;
    const bad = { decide: (f, P) => { const d = P ? mod.decide(f, P) : mod.decide(f), as = listOf(d); if (as[0]?.tool !== tool) return d; const b = bug(as, catalog); if (!b) return d; applied = true; return { ...d, actions: b }; } };
    const caught = !runChecks(bad, cases, undefined, catalog).pass;
    if (applied) out.push({ mutation: `${name} (${tool})`, caught });
  }
  for (const [name, bug] of Object.entries(MONEY_BUGS)) {
    let applied = false;
    const bad = { decide: (f, P) => { const d = P ? mod.decide(f, P) : mod.decide(f); if (!total(d)) return d; applied = true; return { ...d, money: bug(d.money.filter(m => Number(m.amount_cents))) }; } };
    const caught = !runChecks(bad, cases, undefined, catalog).pass;
    if (applied) out.push({ mutation: name, caught });
  }
  return { planted: out.length, caught: out.filter(m => m.caught).length, mutants: out };
}

/**
 * The whole loop for one version. Returns { source, mode, gate, mutation, checks, models } where mode is
 * "code" (generated decide() released) or "guarded-agent" (gate did not pass: decide() is not used).
 */
/** Two messages about one thing are put together by the app itself: builder and examiner are not asked about that rule, its fact or its action. */
export function withoutMerge(mold) {
  if (!mold.facts?.some(f => f.name === EARLIER)) return mold;
  return { ...mold, facts: mold.facts.filter(f => f.name !== EARLIER), actions: (mold.actions ?? []).filter(a => !isMergeTool({ name: a.tool })), rules: mold.rules.filter(r => !(/\bmerg/i.test(r.text) && /ticket|message|case|request/i.test(r.text))) };
}

/**
 * Approval rules under which the code forgets what is to be approved: it hands the case over, or asks for a yes to nothing. Seen from the mold and the code
 * alone (a case that pays, once more with each yes/no fact turned to yes), so the builder may be told.
 */
export function handsOverApprovals(mod, mold, cases) {
  const asks = new Set(approvalRoutes(mold).map(r => r.rule)), out = new Set(), run = f => { try { return mod.decide(structuredClone(f)); } catch { return null; } };
  const empty = d => { const rs = (d?.rules ?? []).map(String); return d && rs.some(r => asks.has(r)) && (d.handoff && rs.every(r => asks.has(r)) || d.needs_approval && !d.handoff && !d.ask_customer && !listOf(d).length && !(d.money ?? []).length) ? rs.filter(r => asks.has(r)) : []; };
  for (const c of cases) {
    const d = run(c.facts); if (d?.handoff) empty(d).forEach(r => out.add(r)); // an unknown amount may leave a yes to nothing; a known one may not
    if (paidOut(d) && !d.handoff) for (const f of mold.facts ?? []) if (f.type === "boolean" && c.facts[f.name] !== true) empty(run({ ...c.facts, [f.name]: true })).forEach(r => out.add(r));
  }
  return [...out];
}

export async function buildVersion(full, { orderId, product, checksRepo, repairs = 2, reuse = null, focus = null, base = null }) {
  const t0 = Date.now(), mold = withoutMerge(full);
  const catalog = mold.actions ?? [];
  const exam = await examine(mold, { orderId, product, focus });
  // Actions no check expects get one more request, aimed at them. What is still unchecked afterwards is recorded, not hidden.
  const called = catalog.filter(a => !a.rules || a.rules.length); // an action no rule leads to needs no check
  const gap = focus ? [] : actionCoverage(exam.cases, called).unchecked;
  if (exam.cases.length && gap.length) {
    const more = await examine(mold, { orderId, product, only: gap });
    exam.cases.push(...more.cases.map((c, i) => ({ ...c, id: `a${i + 1}` }))); exam.offSchema.push(...more.offSchema);
  }
  // The same for rules: each rule about cases gets its own check, or is recorded as having none.
  const bare = () => mold.rules.filter(r => !exam.cases.some(c => String(c.rule ?? "").split(/[\s,;+&]+/).includes(r.id)) && !/schedul|summary|webhook|idempoten|retry|service_unavailable|\bposts?\b|posted|channel|reply|signed|tone/i.test(r.text)).map(r => r.id);
  if (!focus && exam.cases.length && bare().length) {
    const more = await examine(mold, { orderId, product, rules: bare() });
    exam.cases.push(...more.cases.map((c, i) => ({ ...c, id: `r${i + 1}` }))); exam.offSchema.push(...more.offSchema);
  }
  // What the client just changed is checked on its own as well: one change left "credit" where the new rule said "refund", and no check had asked.
  const changed = base?.changed ? String(base.changed).split(/[\s,]+/).filter(id => mold.rules.some(r => r.id === id)) : [];
  if (changed.length && exam.cases.length) {
    const more = await examine(mold, { orderId, product, rules: changed });
    exam.cases.push(...more.cases.map((c, i) => ({ ...c, id: `n${i + 1}` }))); exam.offSchema.push(...more.offSchema);
  }
  if (!focus) trace(orderId, "checks.rule_coverage", { unchecked: bare() });
  const coverage = actionCoverage(exam.cases, catalog);
  trace(orderId, "checks.action_coverage", coverage);
  // Parameter-only change: the released code is reused with the new parameters, checked against fresh checks.
  if (reuse?.source && exam.cases.length) {
    checksRepo.commit({ "checks.json": { mold_product: mold.product, rules: mold.rules.map(r => r.id), cases: exam.cases, examiner_model: exam.model, focus } }, `Examiner checks for the change (${exam.cases.length} cases, focus ${focus}) [order ${orderId}]`);
    try {
      const gate = runChecks(await load(reuse.source, mold), exam.cases, mold.params, catalog);
      ledger({ stage: "evaluate.gate", order_id: orderId, product_id: product, harness: "gate", outcome: gate.pass ? "pass" : "fail", ref: `${gate.passed}/${gate.total} (reused code, new params)` });
      if (gate.pass) {
        trace(orderId, "build.done", { mode: "code", reused: true, gate: { pass: true, passed: gate.passed, total: gate.total }, ms: Date.now() - t0 });
        return { source: reuse.source, mode: "code", gate, mutation: reuse.mutation ?? null, coverage, checks: exam.cases, models: { builder: reuse.models?.builder ?? null, examiner: exam.model }, reused: true };
      }
    } catch (e) { trace(orderId, "build.reuse_error", { error: e.message }); }
  }
  checksRepo.commit({ "checks.json": { mold_product: mold.product, rules: mold.rules.map(r => r.id), cases: exam.cases, examiner_model: exam.model } },
    `Examiner checks for ${mold.product} (${exam.cases.length} cases) [order ${orderId}]`);
  let built = null, gate = null, feedback = null, attempts = 0, noFacts = "", misuse = "";
  let cases = exam.cases; const setAside = []; let best = null;
  for (; attempts <= repairs; attempts++) {
    built = await implement(mold, { orderId, product, avoid: exam.model, base: base && best ? { ...base, source: best.built.source } : base, feedback: [feedback, noFacts, misuse].filter(Boolean).join(". ") || null });
    if (!built) { gate = { pass: false, passed: 0, total: exam.cases.length, results: [], error: "builder gave no code" }; break; }
    let mod; try { mod = await load(built.source, mold); } catch (e) { gate = { pass: false, passed: 0, total: exam.cases.length, results: [], error: `does not load: ${e.message}` }; feedback = `module failed to load (${e.message})`; continue; }
    if (typeof mod.decide !== "function") { gate = { pass: false, passed: 0, total: 0, results: [], error: "no decide()" }; feedback = "decide() missing"; continue; }
    const undeclared = undeclaredFacts(built.source, mold);
    if (undeclared.length) { noFacts = `Earlier code read fields that are not facts (${undeclared.join(", ")}): never read those`; gate = { pass: false, passed: 0, total: cases.length, results: [], error: `reads undeclared facts: ${undeclared.join(", ")}` }; feedback = `decide() reads fields that are not facts: ${undeclared.join(", ")}. Use only: ${mold.facts.map(f => f.name).join(", ")}, virtual_now`; ledger({ stage: "evaluate.gate", order_id: orderId, product_id: product, harness: "gate", outcome: "fail", ref: gate.error }); continue; }
    const forgot = handsOverApprovals(mod, mold, cases), probed = g => { for (const r of forgot) { g.results.push({ id: `approval-${r}`, rule: r, runs: 1, pass: false, why: "asks for an approval without the payment or action that waits for it" }); g.total++; g.pass = false; } return g; };
    gate = cases.length ? probed(runChecks(mod, cases, undefined, catalog)) : { pass: false, passed: 0, total: 0, results: [], error: "no checks" };
    if (!gate.pass && gate.total) {
      const failing = cases.filter(c => gate.results.some(r => r.id === c.id && !r.pass));
      const wrong = await adjudicate(mold, failing, mod, null, { orderId, product });
      // Never let the referee empty the check set: at most a third of the checks can be set aside in total.
      const room = Math.max(0, Math.floor(exam.cases.length / 3) - setAside.length);
      for (const w of wrong.slice(0, room)) { setAside.push({ ...w, attempt: attempts + 1 }); }
      const ids = new Set(setAside.map(w => w.id));
      if (wrong.length) { cases = exam.cases.filter(c => !ids.has(String(c.id))); gate = probed(runChecks(mod, cases, undefined, catalog)); }
    }
    ledger({ stage: "evaluate.gate", order_id: orderId, product_id: product, harness: "gate", outcome: gate.pass ? "pass" : "fail", ref: `${gate.passed}/${gate.total}${setAside.length ? ` (${setAside.length} checks set aside by referee)` : ""}` });
    if (!best || gate.passed / Math.max(1, gate.total) > best.gate.passed / Math.max(1, best.gate.total)) best = { built, gate, cases };
    if (gate.pass) break;
    feedback = [...new Set(gate.results.filter(r => !r.pass).map(r => r.rule))].join(", ") || gate.error; // rule ids only
    // Calling a tool that is not an action, or with the wrong arguments, is a mistake about the interface, not about a check: it may be named.
    const shape = [...new Set(gate.results.flatMap(r => r.shape ?? []))].slice(0, 6), over = forgot;
    misuse = (over.length ? `${over.join(", ")} ask for an approval: return needs_approval true with the money or actions that wait, worked out by the other rules, never handoff. ` : "") + (shape.length ? `"actions" may only use ${catalog.map(c => c.tool).join(", ") || "nothing"}, with their own arguments (approval requests, replies and payments are never actions): ${shape.join("; ")}` : "");
  }
  // Partial pass: the code is released for the rules whose checks all pass; cases that touch a failing rule go to the guarded agent.
  let failingRules = [];
  if (!gate?.pass && best && best.gate.total && best.gate.passed / best.gate.total >= 0.5) {
    ({ built, gate, cases } = best);
    failingRules = [...new Set(gate.results.filter(r => !r.pass).map(r => r.rule))];
  }
  // An action the rules call for that no check expects is untested: the gate does not fully pass, and cases that lead to it go to the agent.
  const coverage_ = actionCoverage(cases, called);
  if (gate?.pass && coverage_.unchecked.length) gate = { ...gate, pass: false, error: `no check for: ${coverage_.unchecked.join(", ")}` };
  const untested = built && (gate?.pass || failingRules.length || gate?.total && gate.passed === gate.total) ? coverage_.unchecked : [];
  const mutation = gate?.pass || untested.length || failingRules.length ? await mutate(built.source, cases, catalog, mold) : null;
  if (setAside.length || exam.offSchema?.length) checksRepo.commit({ "set-aside.json": { set_aside_by_referee: setAside, off_schema: exam.offSchema ?? [] } }, `Checks set aside: ${setAside.length} by referee, ${exam.offSchema?.length ?? 0} off-schema [order ${orderId}]`);
  if (mutation) ledger({ stage: "evaluate.mutation", order_id: orderId, product_id: product, harness: "gate", outcome: `${mutation.caught}/${mutation.planted} caught`, ref: "" });
  // For which kinds of request each failing rule failed: the code stays trusted for the others.
  const kind = mold.facts.find(f => f.values?.length > 1 && /kind|type|intent|request/i.test(f.name))?.name, failingOn = {};
  if (kind) for (const r of gate?.results ?? []) if (!r.pass) (failingOn[r.rule] ??= []).push(cases.find(c => c.id === r.id)?.facts?.[kind] ?? null);
  const mode = gate?.pass ? "code" : failingRules.length || untested.length ? "code+agent" : "guarded-agent";
  trace(orderId, "build.done", { mode, failingRules, untested, attempts: attempts + 1, gate: gate && { pass: gate.pass, passed: gate.passed, total: gate.total, error: gate.error }, mutation: mutation && { planted: mutation.planted, caught: mutation.caught }, ms: Date.now() - t0 });
  return { source: built?.source ?? null, mode, failingRules, failingOn, untestedActions: untested, gate, mutation, coverage: coverage_, checks: cases, setAside, offSchema: exam.offSchema ?? [], models: { builder: built?.model ?? null, examiner: exam.model } };
}
