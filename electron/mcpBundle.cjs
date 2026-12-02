/**
 * Claude Desktop extension (.mcpb): a zip with manifest.json and the stdio bridge. Claude Desktop
 * runs the bridge with its own Node; the install screen asks for the Client ID and the secret
 * (stored by Claude as a sensitive value) and hands them to the bridge as OPE_CLIENT_ID / OPE_SECRET.
 * The bridge has no dependencies, so the bundle is just these two files.
 */

const fs = require("node:fs");
const { zipStore, unzipStore, crc32 } = require("./zipStore.cjs");

const TOOL_SUMMARIES = [
  ["editor_status", "What's open in Kula"],
  ["pdf_read_text", "Read a PDF's text"],
  ["pdf_search", "Search a PDF"],
  ["search_pdfs", "Search PDFs across folders"],
  ["vault_check", "Check vault links"],
  ["md_links", "Links in a note"],
  ["md_backlinks", "Backlinks to a note"],
  ["pdf_render_page", "Look at a page"],
  ["pdf_highlight", "Highlight a quoted passage"],
  ["pdf_add_note", "Add a note to a page"],
  ["pdf_list_images", "Pictures on a page"],
  ["pdf_image_to_note", "Put a picture from a PDF into a note"],
  ["snip_list", "Recent page snips staged for AI"],
  ["snip_get", "Look at a staged snip"],
  ["snip_to_clipboard", "Copy a staged snip to the clipboard"],
  ["md_write_many", "Rewrite many notes in one batch"],
  ["journal_list", "AI change journal"],
  ["changes_since", "Journal changes since a time"],
  ["pdf_coverage", "Pages with no highlight or note link"],
  ["md_read", "Read a Markdown note"],
  ["md_get_frontmatter", "Parsed frontmatter and tags"],
  ["list_tags", "Tag counts in the vault"],
  ["md_notes_by_tag", "Notes matching a tag"],
  ["md_read_attachment", "Read an image attachment"],
  ["get_open_todos", "Open checklist tasks"],
  ["append_daily_note", "Append to today's daily note"],
  ["file_read", "Read a text/config file"],
  ["json_get", "Read part of a JSON file"],
  ["file_write", "Write a text/config file"],
  ["json_set", "Set part of a JSON file"],
  ["md_set_property", "Set note frontmatter / tags"],
  ["md_rename", "Rename a note or file"],
  ["md_move", "Move a note or file"],
  ["quarantine", "Move a file to _Quarantine"],
  ["list_scripts", "Allow-listed Kula scripts"],
  ["md_edit", "Edit a Markdown note"],
  ["md_append", "Add to a Markdown note"],
  ["link_to_pdf_page", "Link to a PDF page"],
];

function buildMcpbManifest({ version = "1.0.0", clientId = "", exePath = "" } = {}) {
  const env = { OPE_CLIENT_ID: "${user_config.client_id}", OPE_SECRET: "${user_config.secret}" };
  // Prefer the app's own exe as Node (ELECTRON_RUN_AS_NODE). Claude Desktop's bundled Node often
  // fails to keep the bridge alive on Windows Store installs ("Unable to connect to extension server").
  if (exePath) {
    env.ELECTRON_RUN_AS_NODE = "1";
    env.OPE_EXE = exePath;
  }
  const mcp_config = exePath
    ? { command: exePath, args: ["${__dirname}/server/stdio-bridge.cjs"], env }
    : { command: "node", args: ["${__dirname}/server/stdio-bridge.cjs"], env };
  return {
    manifest_version: "0.2",
    name: "kula",
    display_name: "Kula",
    version: /^\d+\.\d+\.\d+/.test(version) ? version : "1.0.0",
    description: "Read, search and annotate PDFs open in the Kula, edit your Markdown notes, and put pictures from PDFs into notes.",
    long_description:
      "Connects Claude to the Kula on this computer. Claude can read what's open, highlight and comment on PDFs, read and edit notes in your pinned folders and Obsidian vaults, and copy figures from PDFs into notes with a link back to the page. Everything stays on this computer, and every change can be undone in the editor.",
    author: { name: "Kula" },
    server: {
      type: "node",
      entry_point: "server/stdio-bridge.cjs",
      mcp_config,
    },
    tools: TOOL_SUMMARIES.map(([name, description]) => ({ name, description })),
    user_config: {
      client_id: {
        type: "string",
        title: "Client ID",
        description: "From Kula: Settings → AI Access (starts with ope_cid_).",
        required: true,
        ...(clientId ? { default: clientId } : {}),
      },
      secret: {
        type: "string",
        title: "Secret",
        description: "From Kula: Settings → AI Access → Show secret (starts with ope_sk_).",
        sensitive: true,
        required: true,
      },
    },
    compatibility: { platforms: ["win32", "darwin", "linux"], runtimes: { node: ">=18.0.0" } },
  };
}

/** The .mcpb bytes for one connection (the Client ID is pre-filled; the secret never is). */
function buildMcpb({ bridgePath, version, clientId, exePath }) {
  const manifest = buildMcpbManifest({ version, clientId, exePath });
  return zipStore([
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
    { name: "server/stdio-bridge.cjs", data: fs.readFileSync(bridgePath) },
  ]);
}

module.exports = { buildMcpb, buildMcpbManifest, zipStore, unzipStore, crc32 };
