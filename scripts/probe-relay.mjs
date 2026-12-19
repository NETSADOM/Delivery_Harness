// Connects to the Sim Hours relay MCP and lists its tools. Never prints the key.
import { readFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(new URL("../.env", import.meta.url), "utf8")
  .split(/\r?\n/).filter(l => l.includes("=") && !l.startsWith("#"))
  .map(l => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const url = `${env.SIMHOURS_HOST}/api/mcp/relay`;
let session;
async function rpc(method, params, id) {
  const r = await fetch(url, { method: "POST", headers: {
      "Content-Type": "application/json", Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${env.SIMHOURS_RELAY_KEY}`, ...(session ? { "Mcp-Session-Id": session } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", ...(id ? { id } : {}), method, params }) });
  session = r.headers.get("mcp-session-id") ?? session;
  const t = await r.text();
  if (!r.ok) throw new Error(`${method}: HTTP ${r.status} ${t}`);
  const m = t.match(/^data: (.*)$/m); return t ? JSON.parse(m ? m[1] : t) : null;
}
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "halden-probe", version: "0" } }, 1);
console.log("server:", JSON.stringify(init.result?.serverInfo), "protocol:", init.result?.protocolVersion);
await rpc("notifications/initialized", {});
const tools = await rpc("tools/list", {}, 2);
for (const t of tools.result.tools) console.log(`\n## ${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema)}`);
