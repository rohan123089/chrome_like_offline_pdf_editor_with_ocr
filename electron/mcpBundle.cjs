/**
 * Claude Desktop extension (.mcpb): a zip with manifest.json and the stdio bridge. Claude Desktop
 * runs the bridge with its own Node; the install screen asks for the Client ID and the secret
 * (stored by Claude as a sensitive value) and hands them to the bridge as OPE_CLIENT_ID / OPE_SECRET.
 * The bridge has no dependencies, so the bundle is just these two files.
 */

const fs = require("node:fs");
const { zipStore, unzipStore, crc32 } = require("./zipStore.cjs");

const TOOL_SUMMARIES = [
  ["editor_status", "What's open in the PDF Editor"],
  ["pdf_read_text", "Read a PDF's text"],
  ["pdf_search", "Search a PDF"],
  ["pdf_render_page", "Look at a page"],
  ["pdf_highlight", "Highlight a quoted passage"],
  ["pdf_add_note", "Add a note to a page"],
  ["pdf_list_images", "Pictures on a page"],
  ["pdf_image_to_note", "Put a picture from a PDF into a note"],
  ["md_read", "Read a Markdown note"],
  ["md_edit", "Edit a Markdown note"],
  ["md_append", "Add to a Markdown note"],
  ["link_to_pdf_page", "Link to a PDF page"],
];

function buildMcpbManifest({ version = "1.0.0", clientId = "", exePath = "" } = {}) {
  const env = { OPE_CLIENT_ID: "${user_config.client_id}", OPE_SECRET: "${user_config.secret}" };
  if (exePath) env.OPE_EXE = exePath;
  return {
    manifest_version: "0.2",
    name: "offline-pdf-editor",
    display_name: "Offline PDF Editor",
    version: /^\d+\.\d+\.\d+/.test(version) ? version : "1.0.0",
    description: "Read, search and annotate PDFs open in the Offline PDF Editor, edit your Markdown notes, and put pictures from PDFs into notes.",
    long_description:
      "Connects Claude to the Offline PDF Editor on this computer. Claude can read what's open, highlight and comment on PDFs, read and edit notes in your pinned folders and Obsidian vaults, and copy figures from PDFs into notes with a link back to the page. Everything stays on this computer, and every change can be undone in the editor.",
    author: { name: "Offline PDF Editor" },
    server: {
      type: "node",
      entry_point: "server/stdio-bridge.cjs",
      mcp_config: {
        command: "node",
        args: ["${__dirname}/server/stdio-bridge.cjs"],
        env,
      },
    },
    tools: TOOL_SUMMARIES.map(([name, description]) => ({ name, description })),
    user_config: {
      client_id: {
        type: "string",
        title: "Client ID",
        description: "From the PDF Editor: Settings → AI Access (starts with ope_cid_).",
        required: true,
        ...(clientId ? { default: clientId } : {}),
      },
      secret: {
        type: "string",
        title: "Secret",
        description: "From the PDF Editor: Settings → AI Access → Show secret (starts with ope_sk_).",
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
