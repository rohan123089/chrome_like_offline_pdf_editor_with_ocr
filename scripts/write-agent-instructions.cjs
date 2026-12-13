#!/usr/bin/env node
/** Usage: node scripts/write-agent-instructions.cjs <folder>
 *  Adds/refreshes Kula's block in CLAUDE.md and AGENTS.md so terminal Claude Code / Codex call begin_task first. */
const path = require("node:path");
const { writeAgentInstructions } = require("../electron/guideHost.cjs");
const folder = path.resolve(process.argv[2] || ".");
if (!require("node:fs").existsSync(folder)) { console.error("Folder not found: " + folder); process.exit(1); }
const done = writeAgentInstructions(folder);
console.log(done.length ? `Updated ${done.join(", ")} in ${folder}` : `Already up to date in ${folder}`);
