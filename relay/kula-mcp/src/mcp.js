/** Minimal stateless MCP over Streamable HTTP (JSON responses). Enough for claude.ai, Claude Code and Desktop. */
import { TOOLS, callTool } from "./tools.js";

const SERVER = { name: "kula", version: "0.1.0" };
const INSTRUCTIONS =
  "Kula is the user's notes + PDF library (a medical student's vault). This is a read-mostly mirror that works even when their laptop is off: " +
  "search with kula_search, read with kula_read, and propose edits with kula_propose_change (applied later by Kula, with undo). " +
  "Call kula_status if something looks out of date.";

const rpc = (id, result) => ({ jsonrpc: "2.0", id, result });
const rpcErr = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

async function one(msg, mirror) {
  const { id, method, params } = msg || {};
  if (id === undefined) return null; // notification
  switch (method) {
    case "initialize":
      return rpc(id, {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    case "ping": return rpc(id, {});
    case "tools/list": return rpc(id, { tools: TOOLS });
    case "tools/call": return rpc(id, await callTool(params?.name, params?.arguments, mirror));
    default: return rpcErr(id, -32601, `Method not found: ${method}`);
  }
}

export async function handleMcp(request, mirror) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });
  let body;
  try { body = await request.json(); } catch { return Response.json(rpcErr(null, -32700, "Parse error"), { status: 400 }); }
  const batch = Array.isArray(body);
  const out = (await Promise.all((batch ? body : [body]).map((m) => one(m, mirror)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202 });
  return Response.json(batch ? out : out[0]);
}
