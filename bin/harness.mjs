#!/usr/bin/env node
// Starts the delivery harness. Transports:
//  - HTTPS front door on $PORT (the Sim Hours sandbox, or any public address), and/or
//  - the Sim Hours relay, when SIMHOURS_RELAY_KEY is set (no public address needed).
import { startRelay, drainRelay } from "../src/relay.mjs";
import { startHttp } from "../src/http.mjs";
import { existsSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { resumeOrders, resumeFailedDeliveries } from "../src/harness.mjs";
import { env, DATA, sleep } from "../src/infra.mjs";

const useHttp = !!env.PORT, useRelay = !!env.SIMHOURS_RELAY_KEY && env.NO_RELAY !== "1";
if (!useHttp && !useRelay) { console.error("Nothing to serve: set PORT (HTTPS front door) or SIMHOURS_RELAY_KEY (relay) in the environment or .env"); process.exit(1); }
process.on("unhandledRejection", e => console.error("unhandled", e));
resumeOrders();
resumeFailedDeliveries();
let server = null;
if (useHttp) { server = await startHttp(); console.log(`halden-factory: front door on port ${env.PORT}`); }
if (useRelay) { await startRelay(); console.log("halden-factory: listening on the Sim Hours relay."); }
if (process.platform === "win32") { // a laptop that falls asleep misses the client's traffic: keep it awake while the harness runs
  const ps = `$t = Add-Type -PassThru -Name Awake -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [void]$t::SetThreadExecutionState([uint32]2147483651); Wait-Process -Id ${process.pid}`;
  spawn("powershell", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", ps], { stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
}
console.log("Ctrl+C (or create the STOP file in the data folder) to stop after in-flight work.");
const STOP = new URL("STOP", DATA);
rmSync(STOP, { force: true });
let closing = false;
async function shutdown(why) {
  if (closing) return; closing = true;
  console.log(`stopping (${why}): finishing in-flight deliveries…`);
  server?.close(); // stop taking new calls; open ones finish
  if (useRelay) await drainRelay(); else await sleep(2000);
  rmSync(STOP, { force: true });
  process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
setInterval(() => { if (existsSync(STOP)) shutdown("STOP file"); }, 1000);
