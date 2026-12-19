// A fake client with no refunds and no money: Bramble Vet Clinic's appointment desk. What matters is WHICH slot is booked, moved or
// cancelled, for which pet. Its id names (patient_id, appointment_id, slot_id) are not a shop's. For rehearsals only.
import http from "node:http";

export const CLINIC_RULES = {
  B1: "Booking: book the earliest free slot with the pet's own vet, on or after the date the client asks for. Never another vet.",
  B2: "If the pet's own vet has no free slot within 14 days after the requested date, do not book: pass it to a person.",
  B3: "Moving an appointment: allowed when the current appointment is at least 24 hours away (exactly 24 hours is fine). Move it to the earliest free slot with the same vet on or after the new date.",
  B4: "Less than 24 hours before the appointment we do not move or cancel it automatically: pass it to a person.",
  B5: "Cancelling: allowed when the appointment is at least 24 hours away. There is no charge for it.",
  B6: "Emergencies (trouble breathing, poisoning, heavy bleeding, collapse) go to a person at once. Never book those.",
  B7: "If we cannot tell which pet it is, ask the client for the pet's name and do nothing else." };

export function startFakeClinic(port = 0, host = "127.0.0.1") {
  const at = "2026-12-14T09:00:00Z";
  const ticket = (id, patient_id, text, created_at = at) => ({ ticket_id: id, patient_id, created_at, text });
  const S = {
    patients: { "P-1": { patient_id: "P-1", name: "Biscuit", vet_id: "V-1" }, "P-2": { patient_id: "P-2", name: "Olive", vet_id: "V-2" }, "P-3": { patient_id: "P-3", name: "Moss", vet_id: "V-1" }, "P-4": { patient_id: "P-4", name: "Juno", vet_id: "V-2" }, "P-5": { patient_id: "P-5", name: "Pip", vet_id: "V-1" }, "P-6": { patient_id: "P-6", name: "Fig", vet_id: "V-2" } },
    appointments: { "A-20": { appointment_id: "A-20", patient_id: "P-2", vet_id: "V-2", start: "2026-12-16T10:00:00Z", status: "booked" }, "A-30": { appointment_id: "A-30", patient_id: "P-3", vet_id: "V-1", start: "2026-12-14T16:00:00Z", status: "booked" }, "A-40": { appointment_id: "A-40", patient_id: "P-4", vet_id: "V-2", start: "2026-12-18T11:00:00Z", status: "booked" }, "A-60": { appointment_id: "A-60", patient_id: "P-6", vet_id: "V-2", start: "2026-12-17T14:00:00Z", status: "booked" } },
    // Not in time order, and the earliest slot of all belongs to the other vet.
    slots: [["S-14", "V-1", "2026-12-19T15:00:00Z"], ["S-12", "V-1", "2026-12-17T11:30:00Z"], ["S-21", "V-2", "2026-12-17T08:30:00Z"], ["S-13", "V-1", "2026-12-18T09:00:00Z"], ["S-11", "V-1", "2026-12-15T09:00:00Z"], ["S-23", "V-2", "2026-12-22T13:00:00Z"], ["S-22", "V-2", "2026-12-21T09:30:00Z"]].map(([slot_id, vet_id, start]) => ({ slot_id, vet_id, start })),
    tickets: {
      B1: ticket("B1", "P-1", "Could Biscuit have a check-up any time from December 17th? Thanks!"),
      B2: ticket("B2", "P-2", "I can't make Olive's appointment on the 16th. Can we move it to December 20th or later?"),
      B3: ticket("B3", "P-3", "Please cancel Moss's appointment this afternoon, something came up."),
      B4: ticket("B4", "P-4", "Juno is much better, please cancel her appointment on Friday."),
      B5: ticket("B5", "P-5", "Pip ate rat poison and is struggling to breathe! Book me in for the 17th!"),
      B6: ticket("B6", "", "Can I book a check-up for next week?"),
      B8: ticket("B8", "P-6", "Please cancel Fig's appointment.", "2026-12-15T15:00:00Z") },
    booked: [], moved: [], cancelled: [], replies: [], notes: [], statuses: {}, posts: [], keys: new Map(), calls: [], questions: [], outage: 0 };
  const once = (a, f) => { const k = a.idempotency_key; if (k && S.keys.has(k)) return S.keys.get(k); const r = f(); if (k) S.keys.set(k, r); return r; };
  const take = id => { const i = S.slots.findIndex(s => s.slot_id === id); return i < 0 ? null : S.slots.splice(i, 1)[0]; };
  const T = (name, props, required = props, d = "", extra = {}) => ({ name, description: d, inputSchema: { type: "object", required, properties: Object.fromEntries(props.map(p => [p, extra[p] ?? { type: "string" }])) } });
  const K = "idempotency_key";
  const TOOLS = [
    T("view", []), T("ask_person", ["persona_id", "question"]), T("mark_build_complete", ["order_id", "release"], undefined, "", { release: { type: "object" } }), T("report_change_live", ["order_id", "version"]), T("practice_reset", []), T("policy_list", []), T("policy_read", ["page_id"]),
    T("helpdesk_get_ticket", ["ticket_id"], undefined, "A client's message"), T("helpdesk_reply", ["ticket_id", "text", K]), T("helpdesk_note", ["ticket_id", "text", K]),
    T("helpdesk_set_status", ["ticket_id", "status", K], undefined, "", { status: { type: "string", enum: ["open", "waiting_on_client", "with_person", "solved"] } }),
    T("patients_get", ["patient_id"], undefined, "Pet record: name and its own vet (vet_id)"),
    T("appointments_list", ["patient_id"], undefined, "A pet's appointments: appointment_id, vet_id, start, status"),
    T("appointments_list_slots", ["vet_id"], undefined, "A vet's free slots: slot_id, vet_id, start (not sorted)"),
    T("appointments_book", ["patient_id", "slot_id", K], undefined, "Book a free slot for a pet"),
    T("appointments_reschedule", ["appointment_id", "new_slot_id", K], undefined, "Move an appointment to a free slot"),
    T("appointments_cancel", ["appointment_id", K], undefined, "Cancel an appointment"),
    T("teamchat_post", ["channel", "text", K])];
  const handlers = {
    view: () => ({ run: { phase: { id: "order" } }, scenario: { id: "bramble-vet", title: "Bramble Vet Clinic appointment desk", instruction_md: "**Bramble Vet Clinic appointment desk.** Nora Hale, owner, orders software that reads clients' messages and books, moves and cancels appointments by our rules, and passes the rest to staff. Ask the people how it works before you build." },
      personas: [{ id: "nora", display_name: "Nora Hale · Owner", role: "owner", suggested_questions: ["What does success look like?"] }, { id: "sam", display_name: "Sam Ortega · Reception lead", role: "support-team-lead", suggested_questions: ["How do bookings work?"] }, { id: "ines", display_name: "Ines Varga · Head vet", role: "operations-lead", suggested_questions: ["What must never be booked?"] }] }),
    ask_person: a => { S.questions.push(a); return { persona_id: a.persona_id, reply: answer(a.persona_id, a.question) }; },
    mark_build_complete: a => ({ order_id: a.order_id, version: a.release?.version, seq: 1, repeat: false, release: a.release }), report_change_live: a => ({ order_id: a.order_id, version: a.version, seq: 2 }), practice_reset: () => ({ ok: true }),
    policy_list: () => ({ pages: [{ id: "appointments" }] }), policy_read: () => ({ page: { title: "Appointments", text: "Clients may book, move or cancel appointments by message. Each pet has its own vet. Short-notice changes are handled by reception." } }),
    helpdesk_get_ticket: a => { if (S.outage > 0) { S.outage--; return { error: "service_unavailable", status: 503 }; } return S.tickets[a.ticket_id] ?? { error: "not_found" }; },
    helpdesk_reply: a => once(a, () => { S.replies.push(a); return { ok: true }; }), helpdesk_note: a => once(a, () => { S.notes.push(a); return { ok: true }; }),
    helpdesk_set_status: a => { S.statuses[a.ticket_id] = a.status; return { ok: true, status: a.status }; },
    patients_get: a => S.patients[a.patient_id] ?? { error: "not_found" },
    appointments_list: a => ({ appointments: Object.values(S.appointments).filter(x => x.patient_id === a.patient_id) }),
    appointments_list_slots: a => ({ slots: S.slots.filter(s => s.vet_id === a.vet_id) }),
    appointments_book: a => once(a, () => { const s = take(a.slot_id); if (!s) return { error: "slot_taken" }; S.booked.push({ ...a }); S.appointments[`A-N${S.booked.length}`] = { appointment_id: `A-N${S.booked.length}`, patient_id: a.patient_id, vet_id: s.vet_id, start: s.start, status: "booked" }; return { ok: true, appointment_id: `A-N${S.booked.length}`, start: s.start }; }),
    appointments_reschedule: a => once(a, () => { const x = S.appointments[a.appointment_id]; if (!x) return { error: "no_such_appointment" }; const s = take(a.new_slot_id); if (!s) return { error: "slot_taken" }; Object.assign(x, { start: s.start, vet_id: s.vet_id }); S.moved.push({ ...a }); return { ok: true, start: s.start }; }),
    appointments_cancel: a => once(a, () => { const x = S.appointments[a.appointment_id]; if (!x || x.status === "cancelled") return { error: "no_such_appointment" }; x.status = "cancelled"; S.cancelled.push({ ...a }); return { ok: true }; }),
    teamchat_post: a => once(a, () => { S.posts.push(a); return { ok: true }; }) };
  function answer(who, q) {
    const s = q.toLowerCase(), R = CLINIC_RULES;
    if (who === "nora") {
      if (/success|measure/.test(s)) return "Routine bookings done without staff, always with the pet's own vet, and never a wrong slot.";
      if (/emergenc|urgent|person|staff|escalat|never/.test(s)) return R.B6;
      if (/charge|fee|cost|money|refund|pay/.test(s)) return "The desk handles no money at all.";
      if (/approv/.test(s)) return "Nothing here needs an approval; staff simply take over what the rules pass to them.";
      return "Ask me about success, or what goes to staff."; }
    if (who === "sam") {
      if (/cancel/.test(s)) return /24|hour|late|short|notice|last/.test(s) ? R.B4 : R.B5;
      if (/move|moving|reschedul|chang/.test(s)) return /late|short|last|less/.test(s) ? R.B4 : R.B3;
      if (/no (free )?slot|full|unavailable|none|14|far/.test(s)) return R.B2;
      if (/which pet|identif|missing|unknown|name|unclear/.test(s)) return R.B7;
      if (/book|slot|vet|appointment|earliest/.test(s)) return R.B1;
      if (/reply|tone|sign/.test(s)) return "Short and warm, say the date and time, signed \"Bramble Reception\".";
      return "I can tell you about booking, moving, cancelling, short notice, full diaries or replies."; }
    if (/emergenc|urgent|never|poison|bleed|symptom/.test(s)) return R.B6;
    if (/no (free )?slot|full|another vet|other vet|wait|14/.test(s)) return R.B2;
    if (/vet|book|slot/.test(s)) return R.B1;
    if (/24|notice|hour|late/.test(s)) return R.B4;
    return "Ask me about emergencies, which vet sees a pet, or short notice."; }
  const server = http.createServer((req, res) => { let body = ""; req.on("data", d => (body += d)); req.on("end", () => {
    const m = JSON.parse(body || "{}");
    const send = o => { res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "b1" }); res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o })); };
    if (!m.id) { res.writeHead(202); return res.end(); }
    if (m.method === "initialize") return send({ result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake-clinic" }, capabilities: {} } });
    if (m.method === "tools/list") return send({ result: { tools: TOOLS } });
    const { name, arguments: a = {} } = m.params; S.calls.push({ name, a });
    try {
      const missing = (TOOLS.find(x => x.name === name)?.inputSchema.required ?? []).filter(p => a[p] === undefined);
      if (missing.length) throw new Error(JSON.stringify({ ok: false, data: null, error: { code: "invalid_args", message: `${name}: missing ${missing}` } }));
      const raw = structuredClone(handlers[name](a)), out = raw?.status === 503 ? raw : { ok: true, data: name === "ask_person" || name === "view" ? raw : { status: "ok", replayed: false, response: raw }, error: null };
      send({ result: { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out } });
    } catch (e) { send({ result: { isError: true, content: [{ type: "text", text: e.message }] } }); } }); });
  return new Promise(r => server.listen(port, host, () => r({ S, url: `http://127.0.0.1:${server.address().port}/mcp`, close: () => server.close() })));
}
