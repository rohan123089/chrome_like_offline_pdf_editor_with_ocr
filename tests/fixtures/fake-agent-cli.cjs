/**
 * Stand-in for the Claude Code / Cursor Agent / Codex CLIs when agentHost runs them with tools on.
 * FAKE_AGENT_STYLE: claude | cursor | codex   (which stream format to print)
 * FAKE_AGENT_MODE:
 *   ok      a tool call, then a reply that echoes the prompt
 *   args    reply with JSON of { args, stdin, cwd }
 *   error   a failed result (not signed in)
 *   slow    one message, then wait (for Stop)
 * FAKE_AGENT_SIGNED_IN=0 makes `auth status` say loggedIn:false (claude style).
 * The prompt arrives on stdin (claude, codex) or as the argument after -p (cursor).
 */

const style = process.env.FAKE_AGENT_STYLE || "claude";
const mode = process.env.FAKE_AGENT_MODE || "ok";
const argv = process.argv.slice(2);

if (argv.includes("--version")) {
  process.stdout.write(`1.2.3 (Fake ${style})\n`);
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "status") {
  process.stdout.write(`${JSON.stringify({ loggedIn: process.env.FAKE_AGENT_SIGNED_IN !== "0", authMethod: "claude.ai" }, null, 2)}\n`);
  process.exit(0);
}

const line = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  const pAt = argv.indexOf("-p");
  const prompt = style === "cursor" && pAt >= 0 && argv[pAt + 1] && !argv[pAt + 1].startsWith("--") ? argv[pAt + 1] : input;
  const reply = `Echo: ${prompt}`;
  const result = mode === "args" ? JSON.stringify({ args: argv, stdin: input, cwd: process.cwd() }) : reply;

  if (style === "claude") {
    line({ type: "system", subtype: "init", session_id: "sess-claude-1", tools: [] });
    if (mode === "slow") {
      line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "thinking" } } });
      setTimeout(() => process.exit(0), 30000);
      return;
    }
    if (mode === "error") return line({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login", session_id: "sess-claude-1" });
    if (mode === "ok") {
      line({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "mcp__kula__editor_status", input: {} }] } });
      line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: "{\"tabs\":[]}" }] }] } });
      line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Echo: " } } });
      line({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: prompt } } });
      line({ type: "assistant", message: { content: [{ type: "text", text: reply }] } });
    }
    return line({ type: "result", subtype: "success", is_error: false, result, session_id: "sess-claude-1" });
  }

  if (style === "cursor") {
    line({ type: "system", subtype: "init", session_id: "sess-cursor-1" });
    if (mode === "slow") {
      line({ type: "assistant", message: { content: [{ type: "text", text: "thinking" }] } });
      setTimeout(() => process.exit(0), 30000);
      return;
    }
    if (mode === "error") return line({ type: "result", subtype: "error", is_error: true, result: "Not logged in. Run agent login." });
    if (mode === "ok") {
      line({ type: "tool_call", subtype: "started", call_id: "c1", tool_call: { mcpToolCall: { args: { name: "editor_status", args: {} } } } });
      line({ type: "tool_call", subtype: "completed", call_id: "c1", tool_call: { mcpToolCall: { args: { name: "editor_status" }, result: { success: true } } } });
    }
    line({ type: "assistant", message: { content: [{ type: "text", text: result }] } });
    return line({ type: "result", subtype: "success", is_error: false, result, session_id: "sess-cursor-1" });
  }

  // codex
  line({ type: "thread.started", thread_id: "thread-1" });
  if (mode === "slow") {
    line({ type: "item.completed", item: { id: "i0", type: "agent_message", text: "thinking" } });
    setTimeout(() => process.exit(0), 30000);
    return;
  }
  if (mode === "error") return line({ type: "turn.failed", error: { message: "Not logged in" } });
  if (mode === "ok") {
    line({ type: "item.started", item: { id: "i1", type: "mcp_tool_call", server: "kula", tool: "editor_status", arguments: {} } });
    line({ type: "item.completed", item: { id: "i1", type: "mcp_tool_call", server: "kula", tool: "editor_status", status: "completed", result: { content: [] } } });
  }
  line({ type: "item.completed", item: { id: "i2", type: "agent_message", text: result } });
  line({ type: "turn.completed", usage: {} });
});
