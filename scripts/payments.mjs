#!/usr/bin/env node
// Lists every refund and store credit the app asked the client's services for, with the result (from the run's trace table).
//   node scripts/payments.mjs <harness.sqlite> > out.csv      Read-only. Writes no tokens and no customer text.
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true }), totals = {}, texts = {}, paid = [];
const cents = v => v == null ? "" : typeof v === "string" && v.includes(".") ? Math.round(Number(v) * 100) : Number(v);
const complaint = t => [[/never arrived|didn.t arrive|did not arrive/i, "nothing arrived"], [/spoiled/i, "spoiled"], [/missing/i, "missing item"]].filter(([re]) => re.test(t)).map(x => x[1]).join(" and ") || "other";
for (const r of db.prepare("SELECT at, corr, event, data FROM trace WHERE event IN ('world.call','world.error') ORDER BY id").all()) {
  const d = JSON.parse(r.data);
  if (d.tool === "orders_get" && d.result?.order?.total != null) totals[r.corr] = cents(d.result.order.total);
  if (d.tool === "helpdesk_get_ticket") texts[r.corr] ??= (d.result?.ticket?.text || d.result?.text);
  if (!/^payments_(refund|issue_credit)$/.test(d.tool ?? "")) continue;
  const failed = r.event === "world.error" ? String(d.error).match(/"code":"(\w+)"/)?.[1] ?? "failed" : d.result?.error?.code ?? (typeof d.result?.error === "string" ? d.result.error : null);
  paid.push([r.at, r.corr.startsWith("wh:") ? "after an approval" : r.corr, d.tool, cents(d.args?.amount_cents ?? d.args?.amount), failed ?? "ok"]);
}
console.log("time_utc,ticket,tool,amount_cents,order_total_cents,complaint,whole_order_paid_for_a_missing_item,result");
for (const [at, ticket, tool, amount, result] of paid) {
  const kind = complaint(texts[ticket] ?? ""), total = totals[ticket] ?? "";
  console.log([at, ticket, tool, amount, total, kind, kind === "missing item" && amount === total ? "yes" : "no", result].join(","));
}
