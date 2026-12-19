#!/usr/bin/env node
// Follow one delivery (or order, or webhook) through the harness: node bin/trace.mjs <request_id|order_id|webhook_id>
// With no argument: a summary of the run (deliveries by status and version, approvals, orders, ledger totals).
import { db } from "../src/infra.mjs";

const id = process.argv[2];
if (id) {
  const rows = db.prepare("SELECT at,corr,event,data FROM trace WHERE corr=? OR corr=? OR data LIKE ? ORDER BY id").all(id, `wh:${id}`, `%${id}%`);
  for (const r of rows) console.log(`${r.at}  ${r.corr.padEnd(14).slice(0, 14)}  ${r.event.padEnd(26)} ${r.data.length > 600 ? r.data.slice(0, 600) + "…" : r.data}`);
  if (!rows.length) console.log("nothing recorded for", id);
} else {
  console.table(db.prepare("SELECT order_id,kind,state,stage,release,note FROM orders").all());
  console.table(db.prepare("SELECT version, json_extract(response,'$.status') status, count(*) n FROM deliveries GROUP BY 1,2").all());
  console.table(db.prepare("SELECT approval_id,ticket_id,state FROM approvals").all());
  console.table(db.prepare("SELECT stage, model, count(*) calls, sum(tokens_in) tin, sum(tokens_out) tout, round(sum(cost_usd),5) usd FROM ledger GROUP BY 1,2").all());
}
