// Discovery: ask the client's people, record every answer, and turn answers into a mold.
// Anything nobody confirmed stays at its default and is marked as a default.
import { llmJSON, trace, kvGet, kvSet } from "./infra.mjs";
import { POLICY_V1 } from "./app/policy.mjs";
import { planQuestions, planRound, planClarifications, openTopics, buildMold as buildGenericMold } from "./gen/mold.mjs";
import { actionCatalog } from "./gen/actions.mjs";

// One topic per question: people answer one thing at a time. Matched to each person's role.
const BANK = {
  owner: [
    "How do you measure whether this software is working?",
    "What must the software never do?",
    "Which requests must always come to your team instead of being decided by the software?",
    "What should the software do when a request is missing information?",
    "Are any policy changes coming soon, for example seasonal rules?",
    "Do you need any regular summaries or reports from the software?" ],
  finance: [
    "What is the approval limit for a single refund?",
    "Does an amount exactly at the approval limit need approval?",
    "Does the approval limit also apply to store credit?",
    "Where are approvals requested, and who decides them?",
    "What should happen to a request when an approval is rejected?",
    "How does the return label fee work?",
    "When is the original shipping fee refunded?",
    "How do we handle an item that has already been partly refunded?",
    "Where do refunds go: the original payment method, or somewhere else?",
    "What is the most we may ever pay back on one item?" ],
  rules: [
    "What is the return window, and how are the days counted?",
    "What is the rule for late returns?",
    "What is the rule for defective items?",
    "What is the rule for final-sale items?",
    "What is the rule for gifts?",
    "What is the rule for items returned without all their parts?",
    "What is the rule for returning part of a kit or set?",
    "What should happen when the customer gives no order number?",
    "What is the rule for items that arrive damaged or are the wrong item?",
    "What if a replacement is out of stock, or the customer does not want one?",
    "How should replies to customers be written and signed?",
    "Should each reply name the policy rule it is based on?",
    "Which cases does your team find hardest?" ],
  it: [
    "Should the software use test mode or live mode?",
    "Do money calls need idempotency keys?",
    "Which services fail or have outages, and how should the software retry?",
    "How do approval decisions reach the software?",
    "Can the same event or decision arrive twice, or out of order?",
    "Are there quirks in the systems, such as channel names or id formats?",
    "Are there scheduled jobs the software must run?",
    "What access should the software have, and what must it never touch?" ],
  generic: [
    "What should this software do for your team?",
    "What rules must it always follow?",
    "What must it never do?",
    "Which requests should always come to a person?" ]
};
const LAST = "Is there anything the software must know that I have not asked about?";
const roleOf = p => {
  const w = `${p.id} ${p.name ?? ""} ${p.role ?? ""}`;
  if (/finance|money|account|billing|controller/i.test(w)) return "finance";
  if (/\bit\b|tech|engineer|systems|platform|devops|integration/i.test(w)) return "it";
  if (/support|team.lead|agent|policy pages|rules/i.test(w)) return "rules";
  if (/head|operations|owner|ceo|director|manager/i.test(w)) return "owner";
  return "generic";
};
const replyText = r => (typeof r === "string" ? r : r?.data?.reply ?? r?.reply ?? r?.answer ?? r?.data?.answer ?? JSON.stringify(r));
const norm = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The first time window or limit in an answer ("within 14 days", "above $100"), or null. The key is its number and unit, so one limit is followed up once. */
export function otherSide(answer) {
  const m = /\b(?:within|up to|at least|at most|no more than|less than|more than|under|over|above|below|until|for the first)\s+(?:the first\s+)?(\$?\d[\d,.]*\d|\$?\d)\s*(%|percent|[a-z]+)?/i.exec(String(answer ?? ""));
  if (m && /^(%|percent)/i.test(m[2] ?? "") && /success|goal|target|aim|measure|without (staff|a person|touching)|answered|handled/i.test(String(answer))) return null;
  return m && { phrase: m[0].trim(), key: `${m[1]} ${/^\$/.test(m[1]) ? "" : (m[2] ?? "").toLowerCase().replace(/s$/, "")}`.trim() };
}

/** Read the client's own policy pages first (practice copy), so questions go to what the pages leave out. */
async function readPolicyPages(factory, corr) {
  const pages = [];
  try {
    const list = await factory.call("policy_list", {});
    const items = list?.data?.response?.pages ?? list?.data?.pages ?? list?.pages ?? list?.data?.response ?? [];
    for (const p of (Array.isArray(items) ? items : []).slice(0, 12)) {
      const id = p.page_id ?? p.id ?? p;
      try { const r = await factory.call("policy_read", { page_id: String(id) }); pages.push({ id, page: r?.data?.response ?? r?.data ?? r }); } catch {}
    }
  } catch (e) { trace(corr, "discovery.policy_unavailable", { error: e.message }); }
  trace(corr, "discovery.policy_pages", { count: pages.length, pages: pages.map(p => JSON.stringify(p).slice(0, 400)) });
  return pages;
}

export async function discover({ factory, orderId, requestText, corr, budget = 56, generic = false, tools = {}, view: given = null }) {
  const view = given ?? await factory.call("view", {});
  trace(corr, "discovery.view", { view });
  const people = findPeople(view).map(p => ({ id: p.id ?? p.persona_id, name: p.name ?? p.display_name, role: p.role ?? p.title ?? "", suggested: p.suggested_questions ?? [] }));
  const pages = await readPolicyPages(factory, corr);
  const brief = view?.data?.scenario?.instruction_md ?? view?.scenario?.instruction_md ?? requestText;
  // A client we have never seen: questions are planned from its brief, people and pages (Halden's bank is not used).
  let planned = null;
  // Every action the client's tools allow is asked about: when it happens, and when it must not. One person who knows the rules gets these.
  const acts = generic ? actionCatalog(tools).slice(0, 6).map(a => a.tool.replace(/[_.-]+/g, " ")) : [];
  const expert = (people.find(p => roleOf(p) === "rules") ?? people.find(p => !["it", "finance"].includes(roleOf(p))) ?? people[0])?.id;
  const actionQuestions = p => p.id === expert ? [...acts.map(w => `When should the software do "${w}" on its own, and what exactly decides it?`), ...acts.map(w => `When must the software not do "${w}" on its own?`),
    "What should the software do when a request is missing information, or does not say who or what it is about?"] : [];
  // Asked of every client, whatever the brief says: a limit nobody mentioned is the requirement a correct app still gets wrong.
  const holder = (people.find(p => roleOf(p) === "finance") ?? people.find(p => roleOf(p) === "owner") ?? people.find(p => p.id === expert) ?? people[0])?.id;
  const boss = (people.find(p => roleOf(p) === "owner") ?? people[0])?.id;
  const always = p => [...(p.id === holder ? ["Does anything need a person's approval before it happens, above what amount, and who approves it where?"] : []),
    ...(p.id === boss ? ["What does your team always do in this work that is not written down anywhere?"] : [])];
  const queueFor = p => generic ? [...p.suggested, ...always(p), ...actionQuestions(p), ...(planned?.[p.id] ?? BANK.generic), ...(roleOf(p) === "it" ? BANK.it : [])] : [...p.suggested, ...BANK[roleOf(p)]];
  const CLARIFY = 10; // kept back for the second round, once there is a draft to question
  if (generic) budget -= CLARIFY;
  const transcript = [];
  let used = 0;
  const askedText = new Set();

  // Each person's share: their topics, room for follow-ups, and the closing question; scaled to fit the budget.
  const want = people.map(p => queueFor(p).length + 4);
  const scale = Math.min(1, budget / Math.max(1, want.reduce((a, b) => a + b, 0)));
  const limitsAsked = new Set();
  async function interview(person, i) {
    const role = roleOf(person);
    const share = Math.max(5, Math.floor(want[i] * scale));
    let mine = 0, rephrased = 0;
    const queue = queueFor(person);
    const seenAnswers = new Set();
    const ask = async q => {
      if (used >= budget) return null;
      const key = `${person.id}:${norm(q)}`;
      if (askedText.has(key)) return null;
      askedText.add(key); used++; mine++;
      try {
        const r = await factory.call("ask_person", { persona_id: person.id, question: q.slice(0, 500) }, { timeoutMs: 45000 });
        const answer = replyText(r);
        transcript.push({ persona: person.id, role: person.role, question: q, answer });
        return answer;
      } catch (e) { transcript.push({ persona: person.id, role: person.role, question: q, answer: null, error: e.message }); return null; }
    };
    const followed = new Set();
    // Each person gets a fair share of the budget; one question is kept for the closing "anything else".
    while (queue.length && used < budget - 1 && mine < share - 1) {
      const q = queue.shift();
      const a = await ask(q);
      if (!a) continue;
      const n = norm(a);
      // A deflection such as "ask me about A, B or C" means one question per topic, asked next.
      const m = a.match(/(?:ask me (?:about|on)|I can (?:tell you|talk|help you|walk you)(?: about| through| with)?) ([^.]+?)(?: and I'll| and I will|\.|$)/i);
      if (m) {
        const topics = m[1].split(/,|\bor\b|\band\b/).map(x => x.trim()).filter(t => t && !followed.has(t));
        for (const t of topics.reverse()) { followed.add(t); queue.unshift(`What is the exact rule for ${t}?`); }
      } else if (generic && otherSide(a) && !limitsAsked.has(otherSide(a).key)) {
        // A rule with a limit has two sides, and people state the one they were asked about. The other one is asked for, once per limit.
        const { key, phrase } = otherSide(a); limitsAsked.add(key);
        queue.unshift(`You said "${phrase}". What happens on the other side of that limit, for example after it or above it: what exactly is done, paid or refused then?`);
      } else if (seenAnswers.has(n) && rephrased < 2 && !q.startsWith("Specifically")) {
        // The same answer twice: the question did not land, so ask the topic more narrowly (at most twice per person).
        rephrased++;
        queue.unshift(`Specifically: ${q.replace(/^what is the rule for /i, "what happens with ")}`);
      }
      seenAnswers.add(n);
    }
    // Close each interview by asking for what we did not think to ask; once more if that was news.
    const last = await ask(LAST);
    if (last && !seenAnswers.has(norm(last))) await ask("Anything else, even something small?");
  }
  // The questions are limited (60 per order): answers already given are kept if this order is worked on again.
  const kept = generic ? kvGet(`asked:${orderId}`) : null;
  if (generic && !kept?.length) {
    const ask = async ({ persona, question }) => { const p = people.find(x => x.id === persona); used++;
      try { transcript.push({ persona: p.id, role: p.role, question, answer: replyText(await factory.call("ask_person", { persona_id: p.id, question: question.slice(0, 500) }, { timeoutMs: 45000 })) }); }
      catch (e) { transcript.push({ persona: p.id, role: p.role, question, answer: null, error: e.message }); } };
    let next = people.slice(0, 8).filter(p => p.id !== holder).map(p => ({ persona: p.id, question: "What needs your approval before it happens?" })).concat(people.slice(0, 8).flatMap(p => always(p).slice(0, 1).map(question => ({ persona: p.id, question }))));
    for (let round = 1; next?.length && used < budget; round++) {
      await Promise.all(next.slice(0, budget - used).map(ask));
      if (round > 8 || used >= budget) break;
      next = await planRound({ brief, people, pages, tools, transcript, max: Math.min(9, budget - used), round, corr, orderId });
    }
    // What people said they can tell about, and nobody asked: at most two passes, within the questions allowed.
    for (let pass = 0; pass < 2 && used < budget; pass++) { const open = openTopics(transcript).filter(q => people.some(p => p.id === q.persona)).slice(0, budget - used); if (!open.length) break; trace(corr, "discovery.open_topics", { topics: open.map(q => `${q.persona}: ${q.topic}`) }); await Promise.all(open.map(ask)); }
    if (transcript.filter(t => t.answer).length > people.length * 3) kvSet(`asked:${orderId}`, transcript);
  }
  if (generic && !kept?.length && kvGet(`asked:${orderId}`)?.length) { /* interviewed in rounds */ }
  else if (kept?.length) transcript.push(...kept); else {
    if (generic) planned = await planQuestions({ brief, people, pages, tools, corr, orderId });
    await Promise.all(people.map((p, i) => interview(p, i))); if (generic && transcript.some(t => t.answer)) kvSet(`asked:${orderId}`, transcript); }
  trace(corr, "discovery.answers", { count: transcript.length, used });
  if (generic) {
    const draft = () => buildGenericMold({ requestText, brief, transcript, pages, tools, orderId, corr });
    let mold = await draft();
    if (mold.rules.length && !kvGet(`clarified:${orderId}`)) {
      const qs = await planClarifications({ mold, transcript, people, max: Math.min(CLARIFY, 59 - transcript.length), orderId, corr });
      const told = await Promise.all(qs.map(async q => { const p = people.find(x => x.id === q.persona);
        try { return { persona: p.id, role: p.role, question: q.question, answer: replyText(await factory.call("ask_person", { persona_id: p.id, question: q.question.slice(0, 500) }, { timeoutMs: 45000 })) }; }
        catch (e) { return { persona: p.id, role: p.role, question: q.question, answer: null, error: e.message }; } }));
      transcript.push(...told); kvSet(`asked:${orderId}`, transcript); kvSet(`clarified:${orderId}`, true);
      const known = new Set(transcript.slice(0, transcript.length - told.length).map(t => norm(t.answer)));
      if (told.some(t => t.answer && !known.has(norm(t.answer)))) { const better = await draft(); if (better.rules.length) mold = better; }
    }
    return { view, people, transcript, pages, mold };
  }
  const mold = await buildMold({ requestText, transcript, view, orderId, corr });
  return { view, people, transcript, pages, mold };
}

/** The people list, wherever the view keeps it: the first array of objects with an id and a name. */
function findPeople(v, depth = 0) {
  if (!v || typeof v !== "object" || depth > 4) return [];
  for (const k of ["people", "personas", "persons", "contacts", "team"]) if (Array.isArray(v[k]) && v[k].length) return v[k];
  for (const x of Object.values(v)) {
    if (Array.isArray(x) && x.length && x.every(p => p && typeof p === "object" && (p.id ?? p.persona_id) && p.name)) return x;
    const r = typeof x === "object" ? findPeople(x, depth + 1) : [];
    if (r.length) return r;
  }
  return [];
}

const TUNABLE = {
  approvalLimitCents: v => Number.isInteger(v) && v >= 1000 && v <= 500000,
  labelFeeCents: v => Number.isInteger(v) && v >= 0 && v <= 5000,
  fullWindowDays: v => Number.isInteger(v) && v >= 7 && v <= 120,
  lateWindowEndDay: v => Number.isInteger(v) && v >= 30 && v <= 365,
  defectCoverDays: v => Number.isInteger(v) && v >= 30 && v <= 1830,
  handoffReturnsOver: v => Number.isInteger(v) && v >= 1 && v <= 20,
  bonusExemptFromCap: v => typeof v === "boolean",
  approvalAppliesToCredit: v => typeof v === "boolean",
  giftDefectAsCredit: v => typeof v === "boolean"
};

async function buildMold({ requestText, transcript, view, orderId, corr }) {
  const defaults = { ...POLICY_V1 };
  const answers = transcript.filter(t => t.answer).map(t => `[${t.persona}] Q: ${t.question}\nA: ${t.answer}`).join("\n\n");
  const r = answers ? await llmJSON(
    `You turn a client's answers into settings for a returns desk. Only set a key when an answer states it clearly. Money in integer cents.
Keys: ${Object.keys(TUNABLE).join(", ")}, approvalChannel (string like "#refund-approvals"), signoff (string), notes (array of short strings: anything important that does not fit a key).
Defaults now: ${JSON.stringify(defaults)}. Return JSON {"settings": {...}, "evidence": {"key": "short quote"}, "notes": [...]}.`,
    `Request:\n${requestText}\n\nAnswers:\n${answers}`.slice(0, 30000), { ref: orderId, stage: "harness.mold" }) : null;
  const decisions = [];
  const policy = { ...defaults, effectiveFrom: null };
  for (const [k, ok] of Object.entries(TUNABLE)) {
    const v = r?.settings?.[k];
    if (v !== undefined && ok(v)) { if (v !== policy[k]) trace(corr, "mold.override", { k, from: policy[k], to: v, evidence: r?.evidence?.[k] }); policy[k] = v; decisions.push({ key: k, value: v, source: "answer", evidence: r?.evidence?.[k] ?? null }); }
    else decisions.push({ key: k, value: policy[k], source: "default" });
  }
  return {
    product: "halden-refund-desk", client: view?.client ?? view?.brief?.client ?? null, version: 1, orderId,
    request: requestText,
    settings: { approvalChannel: r?.settings?.approvalChannel ?? "#refund-approvals", signoff: r?.settings?.signoff ?? "Halden Trail Support", mode: "test" },
    policies: [policy], decisions, notes: r?.notes ?? [],
    success: "At least 70% of routine tickets closed without a person; zero refunds that break the policy.",
    modelUse: "One model call per ticket to read the customer's words into fields. Dates, amounts, eligibility and approvals are plain code."
  };
}

/** Change order: the request text becomes a parameter patch on the latest policy, effective from virtual_now. */
export async function parseChange({ text, current, corr, orderId }) {
  const r = await llmJSON(
    `A client changed their returns policy. Turn the change into a JSON patch of these settings (only changed keys):
fullWindowDays (int), holiday ({"from":"MM-DD","to":"MM-DD","days":int} for a longer full-refund window on orders DELIVERED in that date range),
lateWindowEndDay (int), creditBonusPct (number, bonus % on store credit for late returns, applied after the label fee),
approvalLimitCents (int cents), labelFeeCents (int cents), incompleteDeductPct (number), handoffReturnsOver (int), defectCoverDays (int).
Current: ${JSON.stringify(current)}. Return {"patch": {...}, "unclear": [strings]}.`, text, { ref: orderId, stage: "harness.change.parse" });
  const patch = { ...(r?.patch ?? {}) };
  // Deterministic fallback/cross-check for the common phrasings.
  const t = text.toLowerCase();
  const lim = t.match(/(?:approval limit|limit)[^$]{0,40}\$\s?(\d[\d,]*)/); if (lim) patch.approvalLimitCents = Number(lim[1].replace(/,/g, "")) * 100;
  const bonus = t.match(/(\d+(?:\.\d+)?)\s?% bonus/); if (bonus) patch.creditBonusPct = Number(bonus[1]);
  const hol = text.match(/delivered from (\w+ \d{1,2}) to (\w+ \d{1,2}) get (\d+) days/i);
  if (hol) { const md = s => { const d = new Date(`${s} 2000 UTC`); return `${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`; }; patch.holiday = { from: md(hol[1]), to: md(hol[2]), days: Number(hol[3]) }; }
  // Only known keys with sane values survive; a holiday window never becomes everyone's window.
  const ok = { ...TUNABLE, creditBonusPct: v => typeof v === "number" && v >= 0 && v <= 50, incompleteDeductPct: v => typeof v === "number" && v >= 0 && v <= 50,
    holiday: v => v && /^\d\d-\d\d$/.test(v.from) && /^\d\d-\d\d$/.test(v.to) && Number.isInteger(v.days) && v.days >= 1 && v.days <= 365 };
  const dropped = [];
  for (const k of Object.keys(patch)) if (!ok[k] || !ok[k](patch[k])) { dropped.push(k); delete patch[k]; }
  if (patch.holiday && patch.fullWindowDays === patch.holiday.days) { dropped.push("fullWindowDays"); delete patch.fullWindowDays; }
  trace(corr, "change.patch", { patch, dropped, unclear: r?.unclear ?? [] });
  return { patch, dropped, unclear: r?.unclear ?? [] };
}
