/**
 * Stand-in for the Claude Code CLI (`claude -p --output-format stream-json`) in tests.
 * FAKE_CLAUDE_MODE picks the behaviour:
 *   ok        stream two text deltas, an assistant message and a success result
 *   args      reply with JSON of the arguments, system prompt, stdin and working folder
 *   nostream  only the closing result line
 *   error     a failed result (not signed in)
 *   slow      one delta, then wait (for Stop and idle-timeout tests)
 */

const fs = require("node:fs");

if (process.argv.includes("--version")) {
  process.stdout.write("9.9.9 (Fake Claude Code)\n");
  process.exit(0);
}

const mode = process.env.FAKE_CLAUDE_MODE || "ok";
const line = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const delta = (text) => line({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  line({ type: "system", subtype: "init", tools: [] });
  if (mode === "slow") {
    delta("thinking");
    setTimeout(() => process.exit(0), 30000);
    return;
  }
  if (mode === "error") {
    line({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
    return;
  }
  if (mode === "args") {
    const args = process.argv.slice(2);
    const sysAt = args.indexOf("--system-prompt-file");
    const system = sysAt >= 0 ? fs.readFileSync(args[sysAt + 1], "utf8") : "";
    line({ type: "result", subtype: "success", is_error: false, result: JSON.stringify({ args, system, stdin: input, cwd: process.cwd() }) });
    return;
  }
  const reply = `Echo: ${input}`;
  if (mode === "ok") {
    delta("Echo: ");
    delta(input);
    line({ type: "assistant", message: { content: [{ type: "text", text: reply }] } });
  }
  line({ type: "result", subtype: "success", is_error: false, result: reply });
});
