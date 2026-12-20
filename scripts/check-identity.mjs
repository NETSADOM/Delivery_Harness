#!/usr/bin/env node
// Says which GitHub account the harness would create repositories and issues with, and which it would use as owner. Changes nothing.
//   node scripts/check-identity.mjs
process.env.QUIET = "1"; process.env.HARNESS_DB ??= "identity-check.sqlite"; // not the database of a live run
const { creator } = await import("../src/gen/repo.mjs"), { env } = await import("../src/infra.mjs");
const who = creator();
console.log(`Token of its own: ${env.HARNESS_GH_TOKEN ? "yes" : "no"}\nCreates repositories as: ${who}\nOwner of the repositories: ${env.GH_OWNER || "(GH_OWNER not set: local only)"}`);
if (env.GH_OWNER && env.GH_OWNER !== who) console.log("These differ: the creator needs the right to create repositories for that owner.");
process.exit(0);
