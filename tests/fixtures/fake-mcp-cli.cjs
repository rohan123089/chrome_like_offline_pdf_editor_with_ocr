/**
 * Fake `claude` / `codex` for mcp-cli tests. Appends each invocation's args as one JSON line
 * to FAKE_MCP_LOG. Exit code comes from FAKE_MCP_REMOVE_CODE / FAKE_MCP_ADD_CODE.
 */
const fs = require("node:fs");

const args = process.argv.slice(2);
const log = process.env.FAKE_MCP_LOG;
if (log) fs.appendFileSync(log, `${JSON.stringify(args)}\n`);
const sub = args[1];
const code = sub === "remove" ? Number(process.env.FAKE_MCP_REMOVE_CODE || 0) : sub === "add" ? Number(process.env.FAKE_MCP_ADD_CODE || 0) : 2;
if (code !== 0) process.stderr.write(`failed ${args.join(" ")}\n`);
process.exit(code);
