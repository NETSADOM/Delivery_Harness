#!/usr/bin/env node
// Counts, minute by minute, the calls to the client's services that answered and that failed (from the run's trace table).
//   node scripts/service-errors.mjs <harness.sqlite> > out.csv      Read-only. Writes no arguments and no tokens, only counts.
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const kind = e => !e ? "empty error" : /HTTP (\d+)/.test(e) ? `http ${e.match(/HTTP (\d+)/)[1]}` : /timeout|aborted/i.test(e) ? "timeout" : /fetch failed/.test(e) ? "fetch failed" : "refused or other";
const kinds = ["empty error", "timeout", "http 429", "http 503", "http 500", "fetch failed", "refused or other"], rows = {};
for (const r of db.prepare("SELECT at, event, data FROM trace WHERE event IN ('world.call','world.error') ORDER BY id").all()) {
  const row = rows[r.at.slice(0, 16)] ??= { ok: 0, ...Object.fromEntries(kinds.map(k => [k, 0])) };
  if (r.event === "world.call") row.ok++;
  else { const k = kind(JSON.parse(r.data).error); row[kinds.includes(k) ? k : "refused or other"]++; }
}
console.log(["minute_utc", "answered", ...kinds.map(k => k.replace(/ /g, "_"))].join(","));
for (const [m, r] of Object.entries(rows)) console.log([m, r.ok, ...kinds.map(k => r[k])].join(","));
