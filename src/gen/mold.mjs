// Generic discovery support and the mold, for a client the harness has never seen.
// The mold is the source a product is built from: what it does, its rules (each with its parameters,
// who said it and why), the services it uses, the decisions taken (defaults marked), and how success is
// measured. Code is regenerated from it.
import { llmJSON, trace } from "../infra.mjs";
import { actionCatalog, isWriteTool, isActionTool, isMoneyTool, listOf, paidOut } from "./actions.mjs";
export { isWriteTool, isMoneyTool } from "./actions.mjs";

const toolLine = t => `${t.name}(${Object.entries(t.inputSchema?.properties ?? {}).map(([k, v]) => `${k}${(t.inputSchema?.required ?? []).includes(k) ? "" : "?"}:${v.enum ? v.enum.map(e => JSON.stringify(e)).join("|") : (v.type ?? "any")}`).join(", ")})${t.description ? " - " + String(t.description).slice(0, 320) : ""}`;
export const toolsDigest = tools => Object.values(tools).filter(t => !/^(view|ask_person|mark_build_complete|report_change_live|practice_reset)$/.test(t.name)).map(toolLine).join("\n");

/** Questions for each person, planned from the brief, their role, their suggested questions and the policy pages. */
export async function planQuestions({ brief, people, pages, tools, perPerson = 12, corr, orderId }) {
  const r = await llmJSON(
    `You plan a discovery interview for software a client ordered. For each person, write short questions, ONE topic per question
(people answer one thing at a time). Aim at what the software must decide: every rule with its exact numbers (limits, windows, fees,
percentages, counts, deadlines), boundaries ("exactly X: in or out?"), exceptions, what goes to a person, approvals (who, where, above
what), how replies must read and be signed, scheduled work (daily/weekly jobs: what, when, where posted), errors/retries/duplicates,
and anything the written pages leave out or contradict. Ask each person about their own area. Return
{"questions": {"<person id>": ["...", ...]}} with up to ${perPerson} questions each, most important first.`,
    `Brief:\n${String(brief).slice(0, 6000)}\n\nPeople:\n${people.map(p => `- ${p.id}: ${p.name} (${p.role}); suggested: ${p.suggested.join(" | ")}`).join("\n")}\n\nPolicy pages:\n${pages.map(p => JSON.stringify(p.page)).join("\n").slice(0, 8000)}\n\nServices:\n${toolsDigest(tools).slice(0, 4000)}`,
    { ref: orderId, stage: "analyse.plan_questions", budgetMs: 90000 });
  const q = r?.questions ?? {};
  trace(corr, "discovery.plan", { planned: Object.fromEntries(Object.entries(q).map(([k, v]) => [k, (v ?? []).length])) });
  return q;
}

/**
 * The next few questions, planned after every round from what is still open. People give a real answer only to a short question about one
 * thing; a general or double question gets small talk, so a topic without a real answer is asked again in other words, or of somebody else.
 */
export async function planRound({ brief, people, pages, tools, transcript, max, round, corr, orderId }) {
  const times = new Map(); for (const t of transcript) if (t.answer) times.set(t.answer, (times.get(t.answer) ?? 0) + 1);
  const r = await llmJSON(
    `You interview a client's people before software is built for them, a few questions at a time. Each person gives a real answer only to a SHORT, plain question about
ONE concrete thing in their own work. A general question ("what is the exact rule for..."), a long one, or two in one gets small talk or "ask me about X".
Write the next questions: at most 14 words each, everyday words, the thing named in the singular as the client would say it ("What is the cutoff for a change?", "Can we swap in a meal
with a customer's allergen?", "What happens when the same customer writes twice?"). Never name a software tool, never ask about tax, accounting systems or turnaround times.
Work through these topics; each needs a REAL answer, from the person whose work it is (when unsure, ask two people):
- every kind of request in the brief, one by one, and what decides it; every thing that can go wrong with what the client delivers
- each written page: is it still right, and what does it leave out; every safety or health matter in it
- money: what is paid back, how (card, credit), how much, what proof is needed, when never; records with a special mark (gift, sale, already refunded)
- approvals: ask EVERY person what needs their approval, above what amount, and where they give it
- special customers; a customer who writes twice or opens two tickets about one thing; a message that is unclear; a rejected approval
- deadlines: the day, the hour, the time zone, and what happens after; scheduled jobs: what the report must hold
- who must be told of a change; what must always go to a person; how a reply must read
When an answer has a limit, ask once what happens on its other side. When somebody says "ask me about X, Y", ask about X and about Y, each with a small concrete situation.
A topic that got small talk is asked again in different words, or of another person. Never repeat a question, and never ask what is already answered.
Return {"questions": [{"persona": "person id", "topic": "...", "question": "..."}]}, at most ${max}, the most costly gap first; {"questions": []} only when every topic has a real answer.`,
    `Brief:\n${String(brief).slice(0, 5000)}\n\nPeople:\n${people.map(p => `- ${p.id}: ${p.name} (${p.role})${p.suggested.length ? `; they suggest: ${p.suggested.join(" | ")}` : ""}`).join("\n")}\n\nWritten pages:\n${pages.map(p => JSON.stringify(p.page)).join("\n").slice(0, 8000)}\n\nWhat their systems can do:\n${toolsDigest(tools).slice(0, 3500)}\n\nSo far (round ${round}):\n${transcript.map(t => `[${t.persona}] ${t.question}\n  -> ${t.answer ?? "(no answer)"}${times.get(t.answer) > 1 ? " (said more than once)" : ""}`).join("\n").slice(0, 24000) || "nothing yet"}`,
    { ref: orderId, stage: "analyse.plan_questions", prefer: "strong", budgetMs: 120000, maxTokens: 3000 });
  const asked = new Set(transcript.map(t => `${t.persona}:${flat(t.question)}`));
  const qs = (Array.isArray(r?.questions) ? r.questions : []).filter(q => q?.question && people.some(p => p.id === q.persona) && !asked.has(`${q.persona}:${flat(q.question)}`)).slice(0, max);
  trace(corr, "discovery.round", { round, asked: qs });
  return r ? qs : null;
}

/**
 * A second, short round: the draft rules are read for what is still open (two ways to read a rule, a case no rule settles, an amount nobody
 * gave an example of), and the person who knows is asked, with a concrete example, before anything is built.
 */
export async function planClarifications({ mold, transcript, people, max, orderId, corr }) {
  const r = await llmJSON(`You check a rule list before software is built from it, and write the questions that are still open. Look for: a rule two
careful people could apply differently, above all what exactly is paid, credited or charged; two rules that could both apply to one case, and which wins; a
common request no rule settles; what happens after a deadline or above a limit; who else must be told (which team, in which channel) when
something changes; whether an order that never arrived at all is paid back with or without its delivery fee; which approval applies when two people approve different things; where a deadline has an hour, its time zone; what happens to money already paid or a box, visit or order already on its way
when somebody stops or changes something. Short rules always leave such cases open. Make each question ONE concrete example with numbers or dates that has one
answer, in one sentence of at most 25 words: people answer the first thing they recognise in a long question ("A member who cancels on day 20 paid $59 this month: how much do they get back, if anything?"). Never ask what the answers below already settle.
Address each to the person whose area it is. Return {"questions": [{"persona": "person id", "question": "..."}]}, between ${Math.min(5, max)} and ${max}, the one that could cost
the client most first.`,
    `People:\n${people.map(p => `- ${p.id}: ${p.name} (${p.role})`).join("\n")}\n\nRules:\n${mold.rules.map(x => `${x.id}: ${x.text}`).join("\n")}\nParams: ${JSON.stringify(mold.params)}\nApproval: ${JSON.stringify(mold.approval)}\nActions the app can take: ${JSON.stringify(mold.actions)}\n\nAnswers so far:\n${transcript.filter(t => t.answer).map(t => `[${t.persona}] ${t.question}\n${t.answer}`).join("\n").slice(0, 22000)}`,
    { ref: orderId, stage: "analyse.clarify", budgetMs: 60000, maxTokens: 2500, prefer: "strong" });
  const qs = (Array.isArray(r?.questions) ? r.questions : []).filter(q => q?.question && people.some(p => p.id === q.persona)).slice(0, max);
  trace(corr, "discovery.clarify", { asked: qs });
  return qs;
}

const MOLD_SPEC = `{
 "product": "short-kebab-name",
 "purpose": "one sentence",
 "success": "how the client measures success, quoted if stated",
 "kinds": [{"kind": "ticket.created | schedule.<name> | ...", "what": "what the app must do for it"}],
 "params": {"<snake_case_name>": <number|string|boolean>},   // every number a rule uses; money in integer cents
 "rules": [{"id": "R1", "text": "the rule in one sentence, with its numbers", "params": ["names used"],
            "source": {"persona": "id or 'policy page' or 'request'", "quote": "short exact quote"},
            "default": false, "reason": "why this rule is in the mold"}],
 "approval": {"limit_cents": <int|null>, "inclusive": <true only when EXACTLY the limit also needs approval; "above $X" is false>, "applies_to": ["refund","credit",...], "tool": "tool name", "channel": "name without #", "rule": "R.."},
 "handoff": {"triggers": ["..."], "status": "status value for 'with a person'", "rule": "R.."},
 "missing_info": {"action": "what to do when a request lacks what is needed", "rule": "R.."},
 "reply": {"signoff": "...", "style": "...", "cite_rules": true},
 "facts": [{"name": "snake_case", "type": "number|integer|string|boolean|date|list", "description": "what it is and where it comes from (ticket text, a record field); for a list, the fields of each item, named as in the records", "values": ["allowed values, for enums"]}],
   // facts MUST cover every input of every rule: the request kind (enum, listing each value), every amount a money rule computes
   // from, ONE fact per amount named for the record it comes from (e.g. "joining_fee_paid_cents", "duplicate_charge_cents",
   // "annual_charge_cents"; never one vague "refund_amount_cents"), every date a window uses, every count, one boolean
   // per hand-off trigger (e.g. "mentions_injury"), and one boolean per required check (e.g. "identity_verified").
   // When a rule pays back what was missing, spoiled or wrong, its amount fact is the price of EVERYTHING affected, and its description says so:
   // "price in cents of all affected items together (price x number), extras too; everything paid for the order when the whole order never came"
   // (e.g. "affected_items_cents"), never the price of one piece.
   // For a cut-off or deadline, the full date-time it falls on when a record holds it (e.g. "cutoff_at"), type "date".
   // Facts are raw values, never a rule's own conclusion: "appointment_start" and not "is_short_notice", "order_date" and not
   // "is_eligible" (the code compares them with the params).
   // Also every id and value the app's actions take as arguments (e.g. "member_id", "requested_date"); when a rule CHOOSES
   // among records (a slot, an item, a technician), a "list" fact holding the candidates with the fields the rule compares.
 "decisions": [{"key": "...", "value": "...", "default": true, "reason": "why this default; who should confirm"}]
}`;

/** The answers (and policy pages) become a mold. Anything nobody stated is a marked default with its reason. */
export async function buildMold({ requestText, brief, transcript, pages, tools, orderId, corr }) {
  const answers = transcript.filter(t => t.answer).map(t => `[${t.persona}] Q: ${t.question}\nA: ${t.answer}`).join("\n\n");
  const r = await llmJSON(
    `You write the MOLD for a client's app from their request, their policy pages and their people's answers. Be exact: copy every number,
boundary and exception. Every rule cites its source (person id and a short quote, or "policy page"). Where nobody said something the
app must still decide, add a rule or decision with "default": true and a reason. Money in integer cents. "facts" lists EVERY input the
rules need (the app's reader fills them from the request and the services' records): a rule whose inputs are not all facts cannot be
coded. An answer to a concrete example settles how its rule is read: write the rule so that it gives exactly that result, boundaries included. When two rules ask different people or channels for an approval, keep
them as two rules, each with its channel as "#name", and a case under both needs both. When goods are delivered and nobody said what is owed if a whole order never arrives, add a default rule: everything paid for it, fees included. Money rules need the amounts they compute from as integer-cent facts; windows need both dates. Return JSON in this shape:\n${MOLD_SPEC}`,
    `Request:\n${requestText}\n\nBrief:\n${String(brief).slice(0, 5000)}\n\nPolicy pages:\n${pages.map(p => JSON.stringify(p.page)).join("\n").slice(0, 10000)}\n\nAnswers:\n${answers}`.slice(0, 45000) +
    `\n\nServices:\n${toolsDigest(tools).slice(0, 5000)}`,
    { ref: orderId, stage: "analyse.mold", budgetMs: 150000, maxTokens: 8000, prefer: "strong" });
  const mold = normalizeMold(r ?? {}, { requestText });
  const said = [requestText, brief, ...pages.map(p => JSON.stringify(p.page)), ...transcript.map(t => t.answer)].filter(Boolean).join("\n");
  const invented = mold.rules.filter(x => !x.default && isInvented(x, said)).map(x => x.id);
  mold.rules = mold.rules.filter(x => !invented.includes(x.id));
  if (invented.length) trace(corr, "mold.rules_dropped", { invented });
  fixInclusive(mold);
  mold.actions = actionCatalog(tools); // from the client's tools, not from a model
  await auditRules(mold, { answers, said, pages, orderId, corr });
  await auditFacts(mold, { orderId, corr });
  mold.notices = await readNotices(mold, { tools, orderId, corr });
  trace(corr, "mold.built", { rules: mold.rules.length, defaults: mold.rules.filter(x => x.default).length + mold.decisions.filter(d => d.default).length, params: mold.params, approval: mold.approval });
  return mold;
}

/** Every approval rule with the channel it names, read from the rule's own words. */
export const EARLIER = "earlier_case_id";
export function approvalRoutes(mold) {
  const main = mold.approval?.channel ? [{ rule: mold.approval.rule ?? "", channel: mold.approval.channel }] : [];
  const read = mold.rules.filter(r => /approv/i.test(r.text)).map(r => ({ rule: r.id, channel: (/#([a-z0-9][\w-]*)/i.exec(r.text) ?? /\b(?:in|on) (?:the )?channel ["'“]?([a-z0-9][\w-]*)/i.exec(r.text) ?? /\b(?:in|on) (?:the )?([a-z0-9]+-[\w-]+)(?: channel)?\b/i.exec(r.text))?.[1] })).filter(r => r.channel);
  return [...read, ...main.filter(m => !read.some(r => r.rule === m.rule))];
}

/**
 * Approval rules that hold for a whole group of customers or cases ("customer ids starting vip-", a fact "is_vip_customer"), read from the rule's
 * words and its quoted source. Rules with an amount are left out (the limit has its own guard), and so are rules with an exception or a "no".
 */
export function groupApprovals(mold) {
  const main = mold.approval?.rule, out = [];
  for (const { rule: id } of approvalRoutes(mold)) {
    const r = (mold.rules ?? []).find(x => x.id === id), text = r?.text ?? "", words = `${text} ${r?.source?.quote ?? ""}`;
    if (!r || id === main && mold.approval?.limit_cents != null || /[€$£]\s?\d|\d\s?(€|euro|dollar|cents)/i.test(text) || /\b(no|not|never|without|except|unless|lacks?|lacking)\b/i.test(text)) continue;
    const ids = /(?:\b(\w+)\s+)?\bids?\b[^.;)]{0,20}?\b(?:start|begin)(?:s|ning|ing)?\b(?:\s+with)?\s+['"“‘]?([a-z0-9]+[-_:])/i.exec(words);
    const flags = (mold.facts ?? []).filter(f => f.type === "boolean" && /^(is|has)_/.test(f.name) && !/approv|refund|over|above/.test(f.name) && f.name.split("_").slice(1).every(w => text.toLowerCase().includes(w))).map(f => f.name);
    if (!ids && !flags.length) continue;
    const all = /\b(anything|everything|any request|all requests)\b/i.test(text), pays = all || /refund|credit|pay|money/i.test(text), acts = all || /change|cancel|skip|pause|swap|address|move|book/i.test(text);
    out.push({ rule: id, noun: ids?.[1]?.toLowerCase() ?? null, prefix: ids?.[2]?.toLowerCase() ?? null, flags, pays: pays || !acts, acts: acts || !pays });
  }
  return out;
}
/** Does a value kept under that noun ("customer", "customer_id") anywhere in the facts or records begin with the prefix? */
const hasId = (x, noun, prefix, key = "") => Array.isArray(x) ? x.some(y => hasId(y, noun, prefix, key)) : x && typeof x === "object" ? Object.entries(x).some(([k, v]) => hasId(v, noun, prefix, k))
  : typeof x === "string" && (noun ? key.toLowerCase().includes(noun) : /customer|client|member|account|user|owner/i.test(key)) && x.toLowerCase().startsWith(prefix);
/** A decision that pays or changes something for such a group waits for that group's approval, whoever decided it and whether or not they thought of it. */
export function withGroupApprovals(d, groups, facts, records = []) {
  if (!d || d.handoff || d.ask_customer) return d;
  const deeds = listOf(d).filter(x => !/(^|_)merge(_|$)/.test(String(x.tool))), pays = paidOut(d) > 0;
  const due = groups.filter(g => (g.pays && pays || g.acts && deeds.length) && (g.flags.some(n => facts?.[n] === true) || g.prefix && (hasId(facts, g.noun, g.prefix) || hasId(records, g.noun, g.prefix)))).map(g => g.rule);
  const named = r => (d.rules ?? []).some(x => new RegExp(`^${r}\\b`).test(String(x)));
  if (!due.length || d.needs_approval && due.every(named)) return d;
  return { ...d, needs_approval: true, rules: [...(d.rules ?? []), ...due.filter(r => !named(r))], actions: listOf(d).map(x => ({ ...x, after_approval: true })) };
}

/** Tools that tell a team something: a write with a channel and words, which is not an approval request. */
export const isPost = t => { const p = t?.inputSchema?.properties ?? {}; return isWriteTool(t) && !isActionTool(t) && !/approv/i.test(t.name) && !!p.channel && Object.keys(p).some(k => /text|message|body/i.test(k)); };
/**
 * Plain code over the model's list: the channel has to stand in that rule's own words, a request for approval is no notice, and when one tool's only rule
 * asks for the post, the post belongs to that tool ("save the new address and post it in dispatch").
 */
export function tieNotices(notices, mold) {
  const all = flat(mold.rules.map(x => x.text).join(" ")), sign = flat(mold.approval?.channel ?? "");
  return notices.filter(n => { if (!n?.channel) return false; const c = flat(n.channel), r = mold.rules.find(x => x.id === n.rule);
    return (r ? flat(r.text) : all).includes(c) && !(sign && c === sign && (!r || /approv/i.test(r.text))); })
    .map(n => { if (n.only_handoff || n.after?.length) return n;
      const own = (mold.actions ?? []).filter(a => a.rules?.length === 1 && a.rules[0] === n.rule).map(a => a.tool); return own.length ? { ...n, after: own } : n; });
}

/**
 * Which team must be told what, read once from the rules: plain code then makes sure the post is sent when the action was done, and only then.
 * null when there is nobody to tell that way, or the model is away: the app then leaves posts to the planner.
 */
export async function readNotices(mold, { tools, orderId, corr }) {
  if (!tools || !Object.values(tools).some(isPost)) return null;
  const deeds = Object.values(tools).filter(t => isActionTool(t) || isMoneyTool(t) && !/approv/i.test(t.name)).map(t => t.name);
  const r = await llmJSON(`You list which team must be told what, from a client's rules. One entry per rule and channel where a rule says something is posted, announced
or told to a team in a chat channel. Return {"notices": [{"rule": "R..", "channel": "channel name without #", "after": ["tools"], "only_handoff": bool, "when": "in a few words"}]}.
after: the tools after which the post is sent, when the rule ties it to something the software did ("every skip is posted" -> the skip tool).
Leave after empty when the rule ties it to the kind of case instead (an injury, a complaint); only_handoff is then true if such a case goes to a person.
Approval requests and scheduled summaries are not notices. Never invent a channel. {"notices": []} when no rule asks for a post.`,
    `Rules:\n${mold.rules.map(x => `${x.id}: ${x.text}`).join("\n")}\n\nTools that do something:\n${deeds.join("\n")}`, { ref: orderId, stage: "analyse.notices", budgetMs: 45000, prefer: "strong" });
  if (!Array.isArray(r?.notices)) return null;
  const out = tieNotices(r.notices, mold).map(n => ({ rule: String(n.rule ?? ""), channel: String(n.channel).replace(/^#/, ""), after: n.only_handoff ? [] : (Array.isArray(n.after) ? n.after : []).filter(t => deeds.includes(t)), only_handoff: !!n.only_handoff, when: String(n.when ?? ""), tied: !n.only_handoff && !!n.after?.length }))
    .filter(n => n.after.length || !n.tied).map(({ tied, ...n }) => n); // tied to a tool that does not exist: not a notice
  trace(corr, "mold.notices", { notices: out });
  return out;
}

/** Whether exactly the limit needs approval is read from the rule's own words, not from the flag a model filled in. */
export function fixInclusive(mold) {
  const a = mold.approval; if (a?.limit_cents == null) return;
  const t = (mold.rules.find(r => r.id === a.rule) ?? mold.rules.find(r => /approv/i.test(r.text)))?.text ?? "";
  if (/exactly[^.;]*(\bnot\b|n't|without)|\b(above|over|more than|exceed\w*)\b/i.test(t) && !/or more|at least|and (above|over|up)|or (above|over)/i.test(t)) a.inclusive = false;
  else if (/or more|at least|and (above|over|up)|or (above|over)/i.test(t)) a.inclusive = true;
}

/** A second reading of the answers: rules the first pass dropped are added, and every action is linked to the rules that lead to it. */
/** The same rule twice, word for word or nearly, with the same numbers: a weaker model repeats the whole list as "missing". */
export function sameRule(a, b) {
  const ws = t => flat(t).split(" "), x = new Set(ws(a)), y = new Set(ws(b)), both = [...x].filter(w => y.has(w)).length, nums = t => [...numbersIn(t)].sort((p, q) => p - q).join();
  return both / Math.max(1, new Set([...x, ...y]).size) >= 0.8 && nums(a) === nums(b) && /\b(not|no|never)\b/.test(flat(a)) === /\b(not|no|never)\b/.test(flat(b));
}

const REDIRECT = /\b(?:tell you about|ask me about|help (?:you )?with|talk (?:to you )?about|questions? about)\s+([^.!?]+)/i;
/**
 * What somebody offered to talk about and was never asked. People who do not know an answer often say what they do know ("I can tell you about skips,
 * swaps, pauses"): each of those that has no real answer yet is worth one question to that person.
 */
export function openTopics(transcript) {
  const out = [], stem = w => w.toLowerCase().slice(0, 5), keys = t => flat(t).split(" ").filter(w => w.length > 3 && !/^(what|specific|else|when|goes|about|with|from|that|this|they|them|your|anything|something|which|there|person)$/.test(w));
  for (const id of new Set(transcript.map(t => t.persona))) {
    const mine = transcript.filter(t => t.persona === id && t.answer), real = mine.filter(t => !REDIRECT.test(t.answer)), offers = mine.filter(t => REDIRECT.test(t.answer)).map(t => REDIRECT.exec(t.answer)[1]);
    const topics = [...new Set(offers.flatMap(o => o.split(/,|;|\bor\b/i)).map(t => t.replace(/^\s*(and|the)\s+/i, "").trim()).filter(t => t.length > 2 && t.length < 80))];
    for (const topic of topics) {
      const ks = keys(topic).map(stem); if (!ks.length || out.some(o => o.persona === id && o.topic === topic)) continue;
      const asked = t => ks.every(k => flat(t.question).split(" ").some(w => w.startsWith(k)) || flat(t.answer).split(" ").some(w => w.startsWith(k)));
      if (!real.some(asked) && !mine.some(t => t.question.includes(`rules for ${topic}`))) out.push({ persona: id, topic, question: `What are the rules for ${topic}? What is allowed, until when, and who approves or must be told?` });
    }
  }
  return out;
}

export async function auditRules(mold, { answers, said = answers, pages, orderId, corr }) {
  const r = await llmJSON(`You check a list of rules against what the client's people said. Return {"missing": [{"text": "the rule in one sentence, with its
exact numbers and boundaries", "params": {"<snake_case>": <number>}, "source": {"persona": "id or 'policy page'", "quote": "short exact quote"}}],
"action_rules": {"<action tool>": ["ids of the rules that lead to it; a rule in missing is M1, M2... by position"]}}.
missing: every rule or exception somebody stated (when to act, when NOT to act, how to choose, what to ask, what goes to a person) that no listed
rule covers in full. Never invent a rule. An action nobody described gets an empty list.`,
    `Rules:\n${mold.rules.map(x => `${x.id}: ${x.text}`).join("\n")}\n\nActions the app can take:\n${JSON.stringify(mold.actions)}\n\nPolicy pages:\n${pages.map(p => JSON.stringify(p.page)).join("\n").slice(0, 6000)}\n\nAnswers:\n${answers.slice(0, 25000)}`,
    { ref: orderId, stage: "analyse.rules_audit", budgetMs: 90000, maxTokens: 4000, prefer: "strong" });
  const ids = new Set(mold.rules.map(x => x.id)), renamed = {}; let n = mold.rules.length;
  for (const [i, x] of (Array.isArray(r?.missing) ? r.missing : []).entries()) {
    if (!x?.text || isQuestion(x.text) || isInvented(x, said)) continue;
    const twin = mold.rules.find(y => sameRule(y.text, x.text)); if (twin) { renamed[`M${i + 1}`] = twin.id; continue; }
    let id; do id = `R${++n}`; while (ids.has(id)); ids.add(id); renamed[`M${i + 1}`] = id;
    const params = Object.entries(x.params ?? {}).filter(([k, v]) => typeof v === "number" && !(k in mold.params)); Object.assign(mold.params, Object.fromEntries(params));
    mold.rules.push({ id, text: String(x.text), params: params.map(([k]) => k), source: x.source ?? { persona: "unknown" }, default: false, reason: "stated by the client; added on the second reading" });
  }
  for (const a of mold.actions) { const l = r?.action_rules?.[a.tool]; a.rules = (Array.isArray(l) ? l : []).map(x => renamed[x] ?? String(x)).filter(x => ids.has(x)); }
  trace(corr, "mold.rules_audit", { added: Object.values(renamed), action_rules: Object.fromEntries(mold.actions.map(a => [a.tool, a.rules])) });
}

/** Every input of every rule must be a fact, or the rule cannot be coded. A second pass adds what is missing. */
export async function auditFacts(mold, { orderId, corr }) {
  // Triggers the rules work out (a limit, a cut-off, a conflict between records) are the code's business; only what is said or found is a trigger.
  if (mold.handoff?.triggers) mold.handoff.triggers = (Array.isArray(mold.handoff.triggers) ? mold.handoff.triggers : [mold.handoff.triggers]).filter(t => !/cut.?off|deadline|\bpast\b|expired|conflict|exceed|\bodd\b|out of stock/i.test(String(t).replace(/_/g, " ")));
  const vague = mold.facts.filter(f => VAGUE_AMOUNT.test(f.name) && f.type !== "boolean").map(f => f.name);
  mold.facts = mold.facts.filter(f => !vague.includes(f.name));
  const r = await llmJSON(`You check that a list of facts covers every input of every rule. For each rule, name the inputs it needs
(amounts in integer cents, dates, counts, enum values, trigger booleans, verification booleans). Return {"missing": [{"name": "snake_case",
"type": "integer|number|string|boolean|date|list", "description": "what it is and where it comes from (for a list: each item's fields, as in the records)", "values": [..enum values, optional]}]}
for inputs NOT already in the facts list (same meaning under another name counts as present). Go through each rule branch by branch: where it gives a different result in different circumstances (one item or all of them, first time or
again, with or without proof), some fact must tell those apart; if none does, add it. A vague amount fact such as
"refund_amount_cents" or "refund_due_cents" (what is owed is for the code to work out, never a fact) does not cover a rule that needs a specific amount (the joining fee paid, the duplicate charge, the annual
charge): add one fact per specific amount, named for the record it comes from. For every action a rule leads to, each argument of that
action must come from a fact, a param or a constant in the rule: add the ids and values that are missing, and a "list" fact with the
candidates when a rule chooses one record among several, plus the value the rule matches them on (e.g. the customer's own technician's id).
"virtual_now" (the moment the customer wrote) is always given: never add a fact for the current time or the time of the request or report.
Also return "request_kinds": every kind of request the rules tell apart, as short snake_case names of what the customer wants (e.g. "cancel", "late_delivery"), and "remove": names of facts that are a rule's own conclusion (e.g. "is_short_notice", "within_window", "is_eligible"), and add the raw
values they were drawn from. Return {"missing": []} if complete.`,
    `Rules:\n${mold.rules.map(x => `${x.id}: ${x.text}`).join("\n")}\nApproval: ${JSON.stringify(mold.approval)}\nHand-off: ${JSON.stringify(mold.handoff)}\nMissing info: ${JSON.stringify(mold.missing_info)}\nActions the app can take: ${JSON.stringify(mold.actions ?? [])}\n\nFacts:\n${JSON.stringify(mold.facts)}${vague.length ? `\n\nRemoved because the code works them out itself: ${vague.join(", ")}. Add the recorded amounts they are worked out from, one fact each, if they are not listed.` : ""}`,
    { ref: orderId, stage: "analyse.facts_audit", budgetMs: 60000, prefer: "strong" });
  const conclusions = new Set((Array.isArray(r?.remove) ? r.remove : []).filter(x => x !== "handoff_trigger" && /^(is|was|within|eligible|qualif)/.test(String(x))));
  mold.facts = mold.facts.filter(f => !conclusions.has(f.name));
  const have = new Set(mold.facts.map(f => f.name));
  const added = addedFacts(r?.missing ?? [], mold).filter(f => !have.has(f.name)).map(f => ({ name: String(f.name), type: f.type ?? "string", description: f.description ?? "", ...(Array.isArray(f.values) && f.values.length ? { values: f.values } : {}) }));
  mold.facts.push(...added);
  // Parameters are not facts (the app passes them separately), and plumbing (keys, webhooks, channels, outages) is not a case fact.
  mold.facts = mold.facts.filter(f => !(f.name in mold.params) && !/idempotency|webhook|service_unavailable|status_code|(^|_)channel(_|$)|reply_text|schedule_time|error_code/i.test(f.name));
  // The code decides on facts, not by searching the customer's words: raw text is not a fact, what it asks for is.
  mold.facts = mold.facts.filter(f => !(f.type === "string" && !f.values && /(^|_)(message|text|body|content)$/i.test(f.name)));
  // Event names (ticket.created) say how a case arrived, not what the customer wants: code cannot tell requests apart by them.
  mold.facts = mold.facts.filter(f => !(f.values?.length && f.values.filter(v => /^[a-z]+\.[a-z_]+$/i.test(String(v))).length * 2 >= f.values.length));
  // The moment of writing is virtual_now. A second name for it is filled in differently by reader, builder and examiner.
  mold.facts = mold.facts.filter(f => !/^(current|now|today|request|report|reported|ticket_created|message|contact)_?((utc_)?(date|time|timestamp|datetime|at|on)(_utc)?)?$/i.test(f.name));
  const out = new Set(notFacts(mold.facts, mold.actions)); mold.facts = mold.facts.filter(f => !out.has(f.name));
  const kinds = [...new Set((Array.isArray(r?.request_kinds) ? r.request_kinds : []).map(String).filter(k => /^[a-z][a-z0-9_]*$/i.test(k)))].slice(0, 20);
  if (!mold.facts.some(f => f.values?.length > 1 && /kind|type|intent|request/i.test(f.name)))
    mold.facts.push({ name: "request_kind", type: "string", description: "what the customer is asking for", values: [...new Set([...(kinds.length > 1 ? kinds : mold.actions.filter(a => a.rules?.length !== 0).map(a => a.tool)), "other", "unclear"])] });
  // Standard facts every case app gets: whether a hand-off trigger is present, and the request kind.
  // The reader says what the customer mentioned. Who the case is about, time windows and limits are for the code to work out: as "triggers"
  // they would send a case to a person that the rules say to ask about, or to decide.
  // What a rule sends to somebody for approval is decided by that approval, not handed over before it is asked for.
  const asks = mold.rules.filter(r => /approv/i.test(r.text)).map(r => flat(r.text).split(" ")), byApproval = t => { const w = flat(t).split(" ").filter(x => x.length > 3 && !/^(large|high|big|refunds?|orders?|requests?|customers?)$/.test(x)); return asks.some(r => w.every(x => r.some(y => y.startsWith(x.slice(0, 5))))); };
  if (mold.handoff?.triggers) mold.handoff.triggers = mold.handoff.triggers.filter(t => t && !byApproval(t));
  if (mold.handoff?.rule && mold.rules.some(r => r.id === mold.handoff.rule && /approv/i.test(r.text))) delete mold.handoff.rule; // an approval is asked for, not handed over
  const triggers = (mold.handoff?.triggers ?? []).filter(Boolean).filter(t => !/unknown|missing|unidentif|cannot tell|can't tell|short notice|\blate\b|within|less than|more than|\bover\b|above|limit|approval|\d/i.test(String(t).replace(/_/g, " ")));
  // Models miscount time: a fact that is already a distance ("hours_until_appointment") becomes the date it was counted from.
  mold.facts = mold.facts.flatMap(f => { const m = /^(?:hours|days|minutes|weeks)_(?:until|to|since|from|before|after)_(.+)$/.exec(f.name); if (!m) return [f];
    return mold.facts.some(g => g !== f && g.name.includes(m[1]) && (g.type === "date" || /_(start|at|on|date|time)$/.test(g.name))) ? [] : [{ name: /_(at|on|date|start)$/.test(m[1]) ? m[1] : `${m[1]}_at`, type: "date", description: `date and time of the ${m[1].replace(/_/g, " ")}, ISO, exactly as in the records` }]; });
  if (triggers.length && !mold.facts.some(f => f.name === "handoff_trigger"))
    mold.facts.push({ name: "handoff_trigger", type: "boolean", description: `true when the case mentions any of: ${triggers.join("; ")} (from the customer's words or the records)` });
  const merge = mold.actions.find(a => /(^|_)merge(_|$)/i.test(a.tool));
  if (merge && mold.rules.some(r => /merg|duplicat|twice|two (tickets|messages|requests)/i.test(r.text))) {
    mold.facts = mold.facts.filter(f => !/(primary|first|second|duplicate|original|other|into)_(ticket|case|message|request)(_id)?$/i.test(f.name));
    mold.facts.push({ name: EARLIER, type: "string", description: `id of an earlier case about the same order AND the same problem, from the record "earlier_cases"; null when there is none. Not null means this case repeats it: the only action is ${merge.tool} of this case into that one, nothing is paid or changed again` });
  }
  trace(corr, "mold.facts_audit", { added: added.map(f => f.name), removed: [...conclusions, ...out] });
  return added;
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const numbersIn = t => new Set([...String(t).toLowerCase().replace(/(\d),(\d{3})/g, "$1$2").matchAll(/\d+(?:\.\d+)?/g)].map(m => Number(m[0])).concat(WORDS.flatMap((w, i) => new RegExp(`\\b${w}\\b`, "i").test(t) ? [i] : [])));
const flat = t => String(t ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * A rule nobody stated: its quote is somebody changing the subject ("Ask me about..."), or neither its quote nor its numbers are in
 * what the client said. The answers are passed without our questions, so a question is never evidence for its own answer.
 */
export function isInvented(rule, said) {
  const q = String(rule.source?.quote ?? "").trim();
  if (/^(you can )?ask me about|^i can (tell|walk|talk)|^i('m| am) not (sure|the)|^i don'?t know/i.test(q)) return true;
  const have = numbersIn(said), known = n => have.has(n) || have.has(n / 100) || have.has(n * 100);
  return !(q && flat(said).includes(flat(q))) && [...numbersIn(rule.text)].some(n => !known(n));
}
// A question nobody answered is not a rule, and neither is a remark about the rules ("no rule specifies...", "rule R8 says..., but").
export const isQuestion = t => /\?\s*$|\bno rule (says|specif|defin|explain|cover|state|describ)|\brules? R\d+\b.*\b(says?|does not|do not)\b|\bneeds? clarification/i.test(String(t));
// Settings of the approval or the hand-off, and a rule's own verdict ("short notice"), are not facts about a case.
const SETTING = /^(limit_cents|inclusive|applies_to|triggers?|trigger_booleans|hand_?off_status|approval_(tool|channel|limit)|action_prompt|signoff|virtual_now)$/i;
// An amount named only for what is done with it ("refund_amount_cents") is the answer, not an input: the reader would have to work it out.
const VAGUE_AMOUNT = /(^|_)(refund|credit|payout|compensation|reimbursement|amount|money)_(is_)?(due|owed|payable)(_|$)|^(total_|net_|final_|requested_)?(refund|credit|payout|compensation|reimbursement)(_amount|_value|_total)?(_due|_owed)?(_in)?(_cents)?$/i;
const VERDICT = /short_notice|within_|in_window|eligib|qualif|is_late|is_early|overdue|expired/i;
/** Facts that would let the reader (a model) make the decision the code must make. */
/**
 * Which proposed facts are about this client. A weaker model copies the examples of its own instructions ("joining fee", "annual charge"), says the
 * request kind again as one yes/no per kind, or adds what the code works out (is it large, is it late): each of those slows the build and misleads it.
 */
export function addedFacts(proposed, mold) {
  const said = flat([...mold.rules.map(r => r.text), JSON.stringify(mold.actions ?? []), JSON.stringify(mold.missing_info ?? ""), JSON.stringify(mold.handoff ?? "")].join(" ")).split(" ");
  const stem = w => w.slice(0, 5), known = new Set(said.map(stem)), kinds = new Set(mold.facts.flatMap(f => f.values ?? []).map(v => flat(String(v).replace(/_/g, " "))));
  const GENERIC = /^(the|and|for|has|have|was|were|is|are|of|in|at|on|by|to|or|id|ids|cents|amount|date|time|number|count|type|kind|name|status|list|value|current|customer|order|paid|total|price|fee|charge)$/;
  return proposed.filter(f => {
    if (!f?.name) return false;
    const words = flat(String(f.name).replace(/_/g, " ")).split(" "), own = words.filter(w => !GENERIC.test(w));
    if (own.length && !own.some(w => known.has(stem(w)))) return false;
    if (own.length > 1 && /cents|integer|number/.test(`${f.name} ${f.type}`) && own.some(w => !known.has(stem(w)))) return false;
    if (f.type === "boolean" && (kinds.has(words.slice(1).join(" ")) || /^is_(large|small|late|early|after|before|over|under|above|below|within|past)_/.test(f.name))) return false;
    return true;
  });
}

export function notFacts(facts, actions = []) {
  const dates = facts.some(f => f.type === "date" || /date|_at$|_on$|start|time/i.test(f.name) && f.type !== "boolean");
  const pools = facts.filter(f => f.type === "list" && /free|available|open|candidate/i.test(f.name)).map(f => f.name.split("_").at(-1).replace(/s$/, ""));
  const args = new Set(actions.flatMap(a => Object.keys(a.args ?? {})));
  return facts.filter(f => SETTING.test(f.name) || VAGUE_AMOUNT.test(f.name) && f.type !== "boolean" || f.type === "boolean" && (VERDICT.test(f.name) && dates || /exceed|(over|above|below|under)_(the_)?(limit|max)/i.test(f.name))
    || f.type !== "list" && args.has(f.name) && pools.some(p => p && f.name.endsWith(`${p}_id`))).map(f => f.name); // the slot the RULE picks from the free ones
}

export function normalizeMold(m, { requestText } = {}) {
  const rules = (Array.isArray(m.rules) ? m.rules : []).filter(r => r && r.text && !isQuestion(r.text)).map((r, i) => ({
    id: String(r.id ?? `R${i + 1}`), text: String(r.text), params: Array.isArray(r.params) ? r.params : [],
    source: r.source ?? { persona: "unknown" }, default: !!r.default, reason: r.reason ?? null })).filter((r, i, all) => !all.slice(0, i).some(x => sameRule(x.text, r.text)));
  // A model sometimes declares the facts under params ("requested_date": "date"): a type name is not a value, so it is a fact.
  const params = {}, declared = [];
  for (const [k, v] of Object.entries(m.params ?? {})) if (typeof v === "string" && /^(string|number|integer|boolean|date|list|array|datetime)$/i.test(v)) declared.push({ name: k, type: /^(array|list)$/i.test(v) ? "list" : /^datetime$/i.test(v) ? "date" : v.toLowerCase(), description: "" });
  else if (["number", "string", "boolean"].includes(typeof v)) params[k] = v;
  const approval = m.approval && typeof m.approval === "object" ? { ...m.approval } : {};
  if (approval.limit_cents != null) approval.limit_cents = Number.isFinite(Number(approval.limit_cents)) ? Math.round(Number(approval.limit_cents)) : null;
  if (approval.channel) approval.channel = String(approval.channel).replace(/^#/, "");
  return {
    format: "mold/v1", product: String(m.product ?? "client-app").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60),
    purpose: m.purpose ?? null, success: m.success ?? null, request: requestText ?? m.request ?? null,
    kinds: Array.isArray(m.kinds) ? m.kinds : [], params, rules, approval,
    handoff: m.handoff ?? {}, missing_info: m.missing_info ?? {}, reply: m.reply ?? {},
    facts: [...(Array.isArray(m.facts) ? m.facts : []).filter(f => f?.name), ...declared.filter(x => !(Array.isArray(m.facts) ? m.facts : []).some(f => f?.name === x.name))].map(f => ({ name: String(f.name), type: f.type ?? "string", description: f.description ?? "", ...(Array.isArray(f.values) && f.values.length ? { values: f.values } : {}) })),
    decisions: Array.isArray(m.decisions) ? m.decisions.map(d => ({ ...d, default: d.default !== false })) : [],
    actions: Array.isArray(m.actions) ? m.actions : [], notices: Array.isArray(m.notices) ? m.notices : null, changes: m.changes ?? [], effective: m.effective ?? []
  };
}

/** Release notes: every rule with its numbers and source, defaults marked. Fits the release's 1,800 characters. */
export function releaseNotes(mold, { version, gate, built }) {
  const head = `${mold.product} ${version}. Built: ${built}. Gate: ${gate}. Rules (source; * = default):`;
  const lines = mold.rules.map(r => `${r.id}${r.default ? "*" : ""}: ${r.text} (${r.source?.persona ?? "?"})`);
  let out = head;
  for (const l of lines) { if ((out + " " + l).length > 1750) { out += " …see mold.json"; break; } out += " " + l; }
  return out;
}

/** A change order becomes new parameter values and rule texts, effective from the change's virtual time. */
/** Numbers in a changed rule that neither the change nor the old rules hold: a model once made 200 of 20. Parameters in cents count as the sum they stand for. */
export function strangeNumbers(r, text, mold) {
  const nums = t => numbersIn(String(t).replace(/\bR\d+\b/g, "")), said = nums(String(text).replace(/\b[a-z]+ (?=(changes?|things?|updates?|points?)\b)/gi, "")) /* "Two changes from now" states no 2 */, old = nums(mold.rules.map(x => x.text).join(" ")), out = [];
  for (const x of r?.rules ?? []) { const was = mold.rules.find(y => y.id === x?.id), had = was ? nums(was.text) : old; for (const n of nums(x?.text ?? "")) if (!said.has(n) && !had.has(n)) out.push(`${x.id}: ${n}`); }
  for (const [k, v] of Object.entries(r?.params ?? {})) if (typeof v === "number" && v !== mold.params?.[k] && ![v, v / 100].some(n => said.has(n))) out.push(`${k}: ${v}`);
  return out;
}

/** Rules the reader says the change touches, but returned word for word as they were: it saw them and did not work the change in. */
export const unmoved = (r, mold) => (r?.rules ?? []).filter(x => mold.rules.some(y => y.id === x?.id && flat(y.text) === flat(x.text ?? ""))).map(x => String(x.id));

export async function parseChangeGeneric({ text, mold, corr, orderId }) {
  const read = problem => llmJSON(
    `A client changed the rules of their app. Given the current mold rules and params, return ONLY what changes:
{"params": {"name": new value (money in integer cents)}, "rules": [{"id": "existing id or new id", "text": "the new rule with its numbers"}],
 "applies_to": "what the change covers (e.g. 'orders delivered Nov 15-Dec 31')", "unclear": ["anything ambiguous"]}.
Keep everything the change does not mention. Use existing param names when the change adjusts them, and return EVERY param whose value changes, text ones
too (a cut-off like "Tuesday 18:00"). Copy the client's own boundary: "over X" leaves exactly X out, "X or more" includes it; never turn one into the other.
A rule that no longer fits because of the change is returned with its new text as well, so that no two rules contradict each other.${problem ?? ""}`,
    `Change order:\n${text}\n\nCurrent params:\n${JSON.stringify(mold.params)}\n\nCurrent rules:\n${mold.rules.map(r => `${r.id}: ${r.text}`).join("\n")}`,
    { ref: orderId, stage: "plan.change", budgetMs: 90000, prefer: "strong" });
  let r = await read();
  for (let i = 0, odd = strangeNumbers(r, text, mold), same = unmoved(r, mold); i < 2 && (odd.length || same.length); i++, odd = strangeNumbers(r, text, mold), same = unmoved(r, mold)) {
    trace(corr, "change.reread", { odd, same });
    const again = await read(`${same.length ? `\nYour last answer returned ${same.join(", ")} with the old text. Read the change order sentence by sentence: where a sentence changes such a rule, write the rule as it is AFTER the change; leave out a rule no sentence changes.` : ""}${!odd.length ? "" : `\nYour last answer held numbers that are neither in the change order nor in the old rule: ${odd.join("; ")}. Copy every number from the change order exactly (20 stays 20; as a param in cents it is 2000).`}`);
    if (again && strangeNumbers(again, text, mold).length + unmoved(again, mold).length < odd.length + same.length) r = again;
  }
  // A number nobody stated never becomes a rule: that line keeps its old text, and the change's own sentence is added as a rule of its own.
  const still = unmoved(r, mold); if (still.length) r = { ...r, rules: r.rules.filter(x => !still.includes(String(x.id))) };
  const left = new Set(strangeNumbers(r, text, mold).map(x => x.split(":")[0]));
  if (left.size) { r = { ...r, params: Object.fromEntries(Object.entries(r.params ?? {}).filter(([k]) => !left.has(k))), rules: [...(r.rules ?? []).filter(x => !left.has(String(x?.id))), { id: `C${(mold.changes?.length ?? 0) + 1}`, text: `From this change on, before any other rule: ${text}` }] }; }
  const patch = { params: {}, rules: [], unclear: r?.unclear ?? [] };
  for (const [k, v] of Object.entries(r?.params ?? {})) if (["number", "string", "boolean"].includes(typeof v)) patch.params[k] = v;
  for (const x of r?.rules ?? []) if (x?.text) patch.rules.push({ id: String(x.id ?? `C${patch.rules.length + 1}`), text: String(x.text) });
  // Cross-check money limits against the change text: "$150" style amounts must agree.
  const lim = text.match(/(?:approval limit|limit)[^$€£]{0,40}[$€£]\s?(\d[\d,]*(?:\.\d\d)?)/i);
  if (lim) {
    const c = Math.round(Number(lim[1].replace(/,/g, "")) * 100);
    const key = Object.keys(mold.params).find(k => /approv/i.test(k) && /limit|threshold|max/i.test(k));
    if (key) patch.params[key] = c;
  }
  trace(corr, "change.patch", patch);
  // Nothing understood is not "nothing to change": shipping the old rules as a new version would tell the client something false.
  if (!Object.keys(patch.params).length && !patch.rules.length) throw Object.assign(new Error("the change could not be read: no rule or number to change"), { retry: !r });
  return patch;
}

/**
 * May the released code run on with new parameters? Only when it reads every changed parameter (one had its cut-off written into the code, and the
 * change did nothing), and no rule says anything new: "credited" that becomes "refunded" needs new code, whatever the numbers do.
 */
export function onlyNumbersChanged(patch, mold, source) {
  const keys = Object.keys(patch.params ?? {}), bare = t => String(t ?? "").toLowerCase().replace(/\d+([.,:]\d+)*/g, "#").replace(/\s+/g, " ").trim();
  if (!keys.length || !source) return false;
  const body = String(source).replace(/PARAMS\s*=\s*\{[\s\S]*?\n\s*\};?/, "");
  return keys.every(k => k in (mold.params ?? {}) && new RegExp(`\\b(P|PARAMS|params)\\??\\.${k}\\b`).test(body) && !hasLiteral(body, mold.params[k]))
    && (patch.rules ?? []).every(r => { const was = mold.rules.find(x => x.id === r.id); return was && bare(was.text) === bare(r.text); });
}
const hasLiteral = (body, v) => typeof v === "string" ? v.length > 2 && body.includes(v) : typeof v === "number" && v > 99 && new RegExp(`\\b${v}\\b`).test(body);

export function applyChange(mold, patch, { orderId, text, effectiveFrom }) {
  const rules = mold.rules.map(r => ({ ...r }));
  for (const nr of patch.rules) {
    const i = rules.findIndex(r => r.id === nr.id);
    const rec = { id: nr.id, text: nr.text, params: rules[i]?.params ?? [], source: { persona: "change order", quote: text.slice(0, 160) }, default: false, reason: `change order ${orderId}` };
    if (i >= 0) rules[i] = rec; else rules.push(rec);
  }
  const params = { ...mold.params, ...patch.params };
  const approval = { ...mold.approval };
  const lk = Object.keys(patch.params).find(k => /approv/i.test(k) && /limit|threshold|max/i.test(k));
  if (lk && Number.isInteger(patch.params[lk])) approval.limit_cents = patch.params[lk];
  // "Over X" and "X or more" differ by exactly X: the client's words in the change decide, whatever the model made of them.
  const said = text.split(/[;!?\n]+|\.(?!\d)/).find(s => /approv/i.test(s) && /\d/.test(s)) ?? "", first = said.search(/\b(over|above|more than|exceeding)\b/i), incl = said.search(/\bor more\b|\bat least\b|\band (over|above|up)\b/i);
  if (lk && (first >= 0 || incl >= 0)) {
    approval.inclusive = incl >= 0 && (first < 0 || incl < first);
    if (!approval.inclusive) for (const r of rules) if (patch.rules.some(n => n.id === r.id) && /approv/i.test(r.text)) r.text = r.text.replace(/\bof (?=.{0,60}\bor more\b)/i, "above ").replace(/ or more\b/i, "");
  }
  return { ...mold, params, rules, approval, changes: [...(mold.changes ?? []), { order: orderId, text, patch, effectiveFrom }],
    effective: [...(mold.effective ?? []), { from: effectiveFrom, params: patch.params }] };
}
