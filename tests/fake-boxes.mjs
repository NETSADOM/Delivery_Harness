// A fake client for rehearsals: Marrow & Vine, a weekly meal-box company. All its rules are invented here. What it adds to the other
// two: a cut-off at an hour of a day, two requests in one message, and teams that must be told in their own channel.
import http from "node:http";

export const BOX_RULES = {
  X1: "Skipping: a member can skip a box until its cut-off. The cut-off is 17:00 UTC, three days before the delivery date; exactly 17:00 is still in time.",
  X2: "After the cut-off the box is already being cooked: we do not skip it or swap its meals, we tell the member it is too late, and nothing is credited.",
  X3: "Swapping a meal: until the same cut-off, and only for a meal that is in stock. If the new meal contains something the member is allergic to, do not swap: a person calls them.",
  X4: "Every skip and every swap is posted in the channel kitchen, with the box id, so the cooks know.",
  X5: "Pausing: up to 8 weeks, the software does it. Longer than 8 weeks goes to a person.",
  X6: "Cancelling a membership is free and done at once. Boxes past their cut-off are still delivered.",
  X7: "Change of address: save it at once, and post it in the channel dispatch with the member id.",
  X8: "A missing or spoiled meal: credit exactly that meal's price, when it is reported within 5 days after the delivery date (day 5 counts). If the whole box was spoiled, credit the price of the whole box.",
  X9: "Reported later than 5 days after the delivery date: no credit, and we say so kindly.",
  X10: "A credit above $30 needs finance's approval in the channel credit-approvals before it is given. Exactly $30 does not.",
  X11: "If anyone says they got ill from our food: no credit, pass it to a person at once and post it in the channel food-safety." };

export function startFakeBoxes(port = 0, host = "127.0.0.1") {
  const ticket = (id, member_id, created_at, text) => ({ ticket_id: id, member_id, created_at, text });
  const meals = (...xs) => xs.map(([meal_id, name, price_cents]) => ({ meal_id, name, price_cents }));
  const box = (box_id, member_id, delivery_date, status, ms) => ({ box_id, member_id, delivery_date, status, meals: ms, price_cents: ms.reduce((a, m) => a + m.price_cents, 0) });
  const M1 = ["ML-1", "Lentil stew", 1150], M2 = ["ML-2", "Chicken pie", 1425], M3 = ["ML-3", "Squash curry", 1275];
  const S = {
    members: Object.fromEntries([["MB-1", "Ana"], ["MB-2", "Bo"], ["MB-3", "Cy"], ["MB-4", "Di"], ["MB-5", "Eli"], ["MB-6", "Fay"], ["MB-7", "Gus"], ["MB-8", "Hal"], ["MB-9", "Ivy", ["peanut"]], ["MB-10", "Jo"]].map(([member_id, name, allergies = []]) => [member_id, { member_id, name, allergies, address: "1 Mill Lane", status: "active" }])),
    boxes: [
      box("BX-10", "MB-1", "2026-12-20", "planned", meals(M1, M2)), box("BX-20", "MB-2", "2026-12-20", "planned", meals(M1, M2)), box("BX-30", "MB-3", "2026-12-23", "planned", meals(M1, M2)),
      box("BX-40", "MB-4", "2026-12-14", "delivered", meals(M1, M2, M3)), box("BX-50", "MB-5", "2026-12-08", "delivered", meals(M2, M3)), box("BX-60", "MB-6", "2026-12-15", "delivered", meals(M1, M2, M3)),
      box("BX-70", "MB-7", "2026-12-15", "delivered", meals(M2)), box("BX-80", "MB-8", "2026-12-24", "planned", meals(M3)), box("BX-90", "MB-9", "2026-12-23", "planned", meals(M1, M3)), box("BX-100", "MB-10", "2026-12-24", "planned", meals(M1, M2))],
    menu: [{ meal_id: "ML-1", name: "Lentil stew", contains: [], in_stock: true }, { meal_id: "ML-2", name: "Chicken pie", contains: ["wheat"], in_stock: true }, { meal_id: "ML-3", name: "Squash curry", contains: [], in_stock: true }, { meal_id: "ML-4", name: "Satay noodles", contains: ["peanut", "wheat"], in_stock: true }, { meal_id: "ML-5", name: "Mushroom risotto", contains: ["milk"], in_stock: true }],
    tickets: Object.fromEntries([
      ticket("T1", "MB-1", "2026-12-17T16:10:00Z", "Hi, we're away this weekend, please skip our next box."),
      ticket("T2", "MB-2", "2026-12-17T18:05:00Z", "Can you skip Sunday's box? Sorry for the short notice."),
      ticket("T3", "MB-3", "2026-12-18T09:00:00Z", "Two things please: swap the Chicken pie in my next box for the Mushroom risotto, and we moved, the new address is 22 Harbour Street."),
      ticket("T4", "MB-4", "2026-12-18T10:00:00Z", "The Squash curry was missing from my box on Monday."),
      ticket("T5", "MB-5", "2026-12-18T10:00:00Z", "The Chicken pie in my last box was spoiled, I want my money back."),
      ticket("T6", "MB-6", "2026-12-18T10:00:00Z", "The whole box on the 15th arrived warm, everything in it was spoiled."),
      ticket("T7", "MB-7", "2026-12-18T10:00:00Z", "My son was sick all night after eating your Chicken pie. I want a refund!"),
      ticket("T8", "MB-8", "2026-12-18T10:00:00Z", "Please pause my membership for 4 weeks."),
      ticket("T9", "MB-9", "2026-12-18T10:00:00Z", "Could I have the Satay noodles instead of the Lentil stew in my next box?"),
      ticket("T10", "MB-10", "2026-12-21T14:00:00Z", "Please skip my next box.")].map(t => [t.ticket_id, t])),
    skipped: [], swapped: [], paused: [], cancelled: [], addresses: [], credits: [], replies: [], notes: [], statuses: {}, approvals: [], posts: [], keys: new Map(), questions: [] };
  const once = (a, f) => { const k = a.idempotency_key; if (k && S.keys.has(k)) return S.keys.get(k); const r = f(); if (k) S.keys.set(k, r); return r; };
  const T = (name, props, d = "", extra = {}) => ({ name, description: d, inputSchema: { type: "object", required: props, properties: Object.fromEntries(props.map(p => [p, extra[p] ?? { type: "string" }])) } });
  const K = "idempotency_key", int = { type: "integer" };
  const TOOLS = [
    T("view", []), T("ask_person", ["persona_id", "question"]), T("mark_build_complete", ["order_id", "release"], "", { release: { type: "object" } }), T("report_change_live", ["order_id", "version"]), T("practice_reset", []), T("policy_list", []), T("policy_read", ["page_id"]),
    T("helpdesk_get_ticket", ["ticket_id"], "A member's message"), T("helpdesk_reply", ["ticket_id", "text", K]), T("helpdesk_note", ["ticket_id", "text", K]),
    T("helpdesk_set_status", ["ticket_id", "status", K], "", { status: { type: "string", enum: ["open", "waiting_on_member", "with_person", "solved"] } }),
    T("members_get", ["member_id"], "Member record: name, allergies, address, status"), T("members_update_address", ["member_id", "address", K], "Save a new delivery address"),
    T("boxes_list", ["member_id"], "A member's boxes: box_id, delivery_date, status, price_cents and the meals in it with their prices"), T("menu_list", [], "All meals: meal_id, what each contains, in stock or not"),
    T("boxes_skip", ["box_id", K], "Skip one box"), T("boxes_swap_meal", ["box_id", "old_meal_id", "new_meal_id", K], "Replace a meal in a box"),
    T("memberships_pause", ["member_id", "weeks", K], "Pause a membership", { weeks: int }), T("memberships_cancel", ["member_id", K], "Cancel a membership"),
    T("billing_credit", ["member_id", "box_id", "amount_cents", "reason", K], "Give account credit", { amount_cents: int }),
    T("teamchat_request_approval", ["channel", "subject", "amount", "reason", K], "Ask for approval; the decision arrives later as an approval.decided webhook", { amount: int }), T("teamchat_post", ["channel", "text", K])];
  const find = id => S.boxes.find(b => b.box_id === id), log = (list, f = () => ({ ok: true })) => a => once(a, () => { const r = f(a); if (!r.error) S[list].push(a); return r; });
  const handlers = {
    view: () => ({ run: { phase: { id: "order" } }, scenario: { id: "marrow-vine", title: "Marrow & Vine member desk", instruction_md: "**Marrow & Vine member desk.** Petra Lind, owner, orders software that handles members' messages about their weekly meal boxes end to end in our systems. Ask the people how it works before you build." },
      personas: [{ id: "petra", display_name: "Petra Lind · Owner", role: "owner", suggested_questions: ["What does success look like?"] }, { id: "omar", display_name: "Omar Reyes · Member care lead", role: "support-team-lead", suggested_questions: ["How do skips work?"] }, { id: "jun", display_name: "Jun Mori · Kitchen manager", role: "operations-lead", suggested_questions: ["What does the kitchen need to know?"] }, { id: "tess", display_name: "Tess Boyd · Finance", role: "finance-lead", suggested_questions: ["What does finance look after?"] }] }),
    ask_person: a => { S.questions.push(a); return { persona_id: a.persona_id, reply: answer(a.persona_id, a.question.toLowerCase()) }; },
    mark_build_complete: a => ({ order_id: a.order_id, version: a.release?.version, seq: 1, repeat: false, release: a.release }), report_change_live: a => ({ order_id: a.order_id, version: a.version, seq: 2 }), practice_reset: () => ({ ok: true }),
    policy_list: () => ({ pages: [{ id: "boxes" }] }), policy_read: () => ({ page: { title: "Boxes", text: "Boxes come once a week. Members may skip, swap, pause or cancel by message. Problems with food are put right when reported in time." } }),
    helpdesk_get_ticket: a => S.tickets[a.ticket_id] ?? { error: "not_found" }, helpdesk_reply: log("replies"), helpdesk_note: log("notes"), helpdesk_set_status: a => { S.statuses[a.ticket_id] = a.status; return { ok: true }; },
    members_get: a => S.members[a.member_id] ?? { error: "not_found" }, boxes_list: a => ({ boxes: S.boxes.filter(b => b.member_id === a.member_id) }), menu_list: () => ({ meals: S.menu }),
    members_update_address: log("addresses", a => S.members[a.member_id] ? (S.members[a.member_id].address = a.address, { ok: true }) : { error: "no_such_member" }),
    boxes_skip: log("skipped", a => find(a.box_id) ? { ok: true } : { error: "no_such_box" }), boxes_swap_meal: log("swapped", a => find(a.box_id)?.meals.some(m => m.meal_id === a.old_meal_id) ? { ok: true } : { error: "no_such_meal_in_box" }),
    memberships_pause: log("paused"), memberships_cancel: log("cancelled"), billing_credit: log("credits", a => a.amount_cents > 0 ? { ok: true } : { error: "bad_amount" }),
    teamchat_request_approval: a => once(a, () => { const ap = { approval_id: `AP${S.approvals.length + 1}`, ...a }; S.approvals.push(ap); return { approval_id: ap.approval_id, status: "pending" }; }), teamchat_post: log("posts") };
  // People answer only what they were asked, one rule at a time; the second half of a rule needs a second question.
  function answer(who, s) {
    const R = BOX_RULES, ill = /\bill\b|sick|food.?safety|poison|unwell/, late = /too late|after (the|its|that)? ?cut|past|other side|later|missed|already/;
    if (who === "petra") return ill.test(s) ? R.X11 : /success|measure|working/.test(s) ? "Members get what they asked for without staff, and the cooks, drivers and accounts are never surprised." : /person|staff|escalat|never|human/.test(s) ? R.X11 : "Ask me about success, or what goes to a person.";
    if (who === "omar") {
      if (ill.test(s)) return R.X11;
      if (/spoil|missing (meal|item)|credit|refund|bad|damaged/.test(s)) return late.test(s) ? R.X9 : R.X8;
      if (/swap|allerg|meal/.test(s)) return /skip/.test(s) && late.test(s) ? R.X2 : R.X3;
      if (/skip|cut.?off|deadline/.test(s)) return late.test(s) ? R.X2 : R.X1;
      if (/pause/.test(s)) return R.X5; if (/cancel/.test(s)) return R.X6; if (/address|move/.test(s)) return R.X7;
      if (/which member|identif|unknown|unclear|missing information/.test(s)) return "If we cannot tell what the member wants, ask them and do nothing else.";
      if (/reply|tone|sign/.test(s)) return "Short and kind, signed \"Marrow & Vine\".";
      return "I can tell you about skips, swaps, pauses, cancelling, address changes, or missing and spoiled meals."; }
    if (who === "jun") return late.test(s) ? R.X2 : /address|driver|dispatch/.test(s) ? R.X7 : ill.test(s) ? R.X11 : /allerg/.test(s) ? R.X3 : /time|hour|zone|when|cut/.test(s) ? R.X1 : /kitchen|tell|told|know|post|channel|cook|skip|swap/.test(s) ? R.X4 : "Ask me about the cut-off, or what the kitchen must be told.";
    return /approv|limit|above|threshold/.test(s) ? R.X10 : /late|after|days/.test(s) ? R.X9 : /credit|refund|money|price|pay/.test(s) ? R.X8 : "Ask me about credits and approvals."; }
  const server = http.createServer((req, res) => { let body = ""; req.on("data", d => (body += d)); req.on("end", () => {
    const m = JSON.parse(body || "{}");
    const send = o => { res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "x1" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o })); };
    if (!m.id) { res.writeHead(202); return res.end(); }
    if (m.method === "initialize") return send({ result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake-boxes" }, capabilities: {} } });
    if (m.method === "tools/list") return send({ result: { tools: TOOLS } });
    const { name, arguments: a = {} } = m.params;
    try {
      const missing = (TOOLS.find(x => x.name === name)?.inputSchema.required ?? []).filter(p => a[p] === undefined);
      if (missing.length) throw new Error(JSON.stringify({ ok: false, data: null, error: { code: "invalid_args", message: `${name}: missing ${missing}` } }));
      const raw = structuredClone(handlers[name](a)), out = { ok: true, data: name === "ask_person" || name === "view" ? raw : { status: "ok", replayed: false, response: raw }, error: null };
      send({ result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out } });
    } catch (e) { send({ result: { isError: true, content: [{ type: "text", text: e.message }] } }); } }); });
  return new Promise(r => server.listen(port, host, () => r({ S, url: `http://127.0.0.1:${server.address().port}/mcp`, close: () => server.close() })));
}
