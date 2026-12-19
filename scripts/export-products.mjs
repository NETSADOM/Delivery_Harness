#!/usr/bin/env node
// Copies what the product repositories and checks repositories hold into this repository, so it can be read without them.
//   node scripts/export-products.mjs <repo name> [...more]      (reads data/repos/<name> and data/checks/<name>-checks; issues through gh)
// Writes products/<repo name>/: mold-<version>.json, build-<version>.json, checks-<version>.json, issues.json, commits.csv, TRACE.md, CHECKS.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
const cell = s => String(s ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const FORMAT = "--format=%H%x1f%an%x1f%ae%x1f%cI%x1f%s";
const log = dir => run("git", ["log", "--reverse", FORMAT], dir).split("\n").map(l => { const [sha, name, email, at, subject] = l.split("\x1f"); return { sha, name, email, at: new Date(at).toISOString(), subject }; });
for (const name of process.argv.slice(2)) {
  const dir = `data/repos/${name}`, cdir = `data/checks/${name}-checks`, out = `products/${name}`;
  mkdirSync(out, { recursive: true });
  const commits = log(dir), ccommits = log(cdir), slug = run("git", ["remote", "get-url", "origin"], dir).replace(/^https:\/\/github\.com\/|\.git$/g, "");
  writeFileSync(`${out}/commits.csv`, "repository,commit,author,email,time_utc,subject\n" + [...commits.map(c => [name, c]), ...ccommits.map(c => [`${name}-checks`, c])].map(([r, c]) => [r, c.sha, c.name, c.email, c.at, `"${c.subject.replace(/"/g, '""')}"`].join(",")).join("\n") + "\n");
  let issues = [];
  try { issues = JSON.parse(run("gh", ["issue", "list", "-R", slug, "--state", "all", "--json", "number,title,body,state,createdAt,author"])).map(i => ({ number: i.number, title: i.title, body: i.body, state: i.state, created_at: i.createdAt, opened_by: i.author?.login })).sort((a, b) => a.number - b.number); } catch (e) { console.error("issues not read:", String(e.message).slice(0, 120)); }
  writeFileSync(`${out}/issues.json`, JSON.stringify(issues, null, 2) + "\n");
  const show = (d, sha, p) => JSON.parse(run("git", ["show", `${sha}:${p}`], d));
  const versions = run("git", ["ls-files", "build"], dir).split("\n").map(f => f.match(/([\d.]+)\.json$/)[1]).sort();
  let checksMd = `# Checks of ${name}: which rule each one covers\n\nMade by scripts/export-products.mjs from the checks repository and the gate record. The case ids are those in \`checks-<version>.json\`, and \`mold-<version>.json\` has the full rules. "Failed" means the code and the check did not agree; the examiner can be the one that is wrong.\n`;
  let trace = `# Trace of ${name}\n\nMade by scripts/export-products.mjs. Every commit below was made by the harness as \`${commits[0].name}\`. The repositories and the issues were created through the GitHub CLI, signed in as \`${slug.split("/")[0]}\`, so GitHub shows that account as their creator.\n\n| Version | Issue | Commit | Time (UTC) | Run | Order | Builder | Examiner | Gate | Ran as |\n|---|---|---|---|---|---|---|---|---|---|\n`;
  for (const v of versions) {
    const sha = run("git", ["log", "--diff-filter=A", "--format=%H", "--", `build/${v}.json`], dir), c = commits.find(x => x.sha === sha);
    const cc = ccommits.filter(x => x.at <= c.at).at(-1);
    const mold = show(dir, sha, "mold.json"), build = show(dir, sha, `build/${v}.json`), checks = show(cdir, cc.sha, "checks.json");
    for (const [n, x] of [["mold", mold], ["build", build], ["checks", checks]]) writeFileSync(`${out}/${n}-${v}.json`, JSON.stringify(x, null, 2) + "\n");
    trace += `| ${v} | #${c.subject.match(/\(#(\d+)\)/)?.[1]} | ${sha.slice(0, 7)} | ${c.at} | ${c.subject.match(/\[run ([^\]]+)\]/)?.[1]} | ${c.subject.match(/\[order ([^\]]+)\]/)?.[1]} | ${build.models.builder} | ${build.models.examiner} | ${build.gate.passed}/${build.gate.total} | ${build.mode} |\n`;
    // Checks the referee set aside are still in checks.json, but not in the gate's results.
    const res = build.gate.results, gone = checks.cases.length - res.length;
    checksMd += `\n## Version ${v}: ${build.gate.passed} of ${build.gate.total} passed\n\nExaminer ${build.models.examiner}, checks commit ${cc.sha.slice(0, 7)}. Planted bugs caught: ${build.mutation ? `${build.mutation.caught} of ${build.mutation.planted}` : "not run"}. Actions no check covers: ${build.untested_actions?.join(", ") || "none"}.${gone ? ` ${gone} of the ${checks.cases.length} checks listed were set aside by the referee and are not counted; the failures are given per rule.` : ""}\n\n| Rule | What it says | Checks | Failed |\n|---|---|---|---|\n`;
    for (const r of mold.rules) { const mine = checks.cases.map((k, i) => ({ ...k, pass: gone ? null : res[i].pass })).filter(k => String(k.rule).split(/[,\s]+/).includes(r.id)); checksMd += `| ${r.id} | ${cell(r.text).slice(0, 150)} | ${mine.map(k => k.id).join(", ") || "**none**"} | ${!mine.length ? "" : gone ? (n => n ? `${n} not passed` : "none")(res.filter(x => !x.pass && String(x.rule).split(/[,\s]+/).includes(r.id)).length) : mine.filter(k => !k.pass).map(k => k.id).join(", ") || "none"} |\n`; }
  }
  trace += `\n## All commits\n\n| Repository | Commit | Time (UTC) | Subject |\n|---|---|---|---|\n` + [...commits.map(c => ["product", c]), ...ccommits.map(c => ["checks", c])].sort((a, b) => a[1].at < b[1].at ? -1 : 1).map(([r, c]) => `| ${r} | ${c.sha.slice(0, 7)} | ${c.at} | ${cell(c.subject)} |`).join("\n") + "\n";
  writeFileSync(`${out}/CHECKS.md`, checksMd); writeFileSync(`${out}/TRACE.md`, trace);
  console.log(`wrote ${out} (${versions.join(", ")}; ${issues.length} issues)`);
}
