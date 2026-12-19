// Prints one table row per rehearsal log given:  node scripts/rehearsal-table.mjs evidence/rehearsals/boxes-*.log
import { readFileSync } from "node:fs";
import { basename } from "node:path";
const short = s => (s ?? "").split("/").pop();
for (const f of process.argv.slice(2)) {
  const t = readFileSync(f, "utf8"), n = re => (t.match(re) ?? []).length;
  const b = [...t.matchAll(/build[^{\n]*(\{.*)/g)].map(m => m[1]).map(x => ({ mode: x.match(/"mode":"([^"]+)"/)?.[1], gate: x.match(/"passed":(\d+),"total":(\d+)/)?.slice(1).join("/"), mut: x.match(/"planted":(\d+),"caught":(\d+)/)?.slice(1).reverse().join("/") ?? "not run", who: x.match(/"builder":"([^"]+)","examiner":"([^"]+)"/)?.slice(1).map(short).join(" / ") }));
  console.log(`| ${basename(f, ".log")} | ${n(/^PASS/gm)} | ${n(/^FAIL/gm)} | ${b[0]?.mode} | ${b[0]?.gate} | ${b[0]?.mut} | ${b[1]?.mode ?? "not recorded"} | ${b[1]?.gate ?? ""} | ${b[0]?.who} | ${t.match(/(?:PASSED|FAILED)\s+\((\d+) s\)/)?.[1]} s |`);
}
