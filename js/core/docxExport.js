/**
 * Markdown note → Word (.docx) that opens with real Word structure: Heading 1–6 styles, bulleted
 * and numbered lists (nested, each numbered list restarting at 1), bold / italic / strike / code /
 * highlight, live hyperlinks, tables, quotes and callouts, code blocks, task boxes, horizontal
 * rules and `\pagebreak`. Wikilinks print their alias or name; embeds become "[embedded: name]".
 * Pure (no DOM): returns the .docx bytes.
 */

import { zipStore } from "./docxImport.js";

const xml = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

function stripFrontmatter(md) {
  const m = /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(md);
  return m ? md.slice(m[0].length) : md;
}

/* ---------- inline ---------- */

const INLINE = /(\*\*\*[^*\n]+\*\*\*)|(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\s][^*\n]*?\*)|(\b_[^_\s][^_\n]*?_\b)|(~~[^~\n]+~~)|(==[^=\n]+==)|(!?\[\[[^\]\n]+\]\])|(!?\[[^\]\n]*\]\([^)\s]+(?:\s+"[^"]*")?\))|(<br\s*\/?>)/g;

/** Inline Markdown → runs: `{ text, b?, i?, s?, code?, mark?, href?, br? }[]`. */
export function inlineRuns(text, base = {}) {
  const src = String(text || "");
  const runs = [];
  let last = 0;
  for (const m of src.matchAll(INLINE)) {
    if (m.index > last) runs.push({ ...base, text: src.slice(last, m.index) });
    const t = m[0];
    if (m[1]) runs.push(...inlineRuns(t.slice(3, -3), { ...base, b: true, i: true }));
    else if (m[2]) runs.push({ ...base, text: t.slice(1, -1), code: true });
    else if (m[3] || m[4]) runs.push(...inlineRuns(t.slice(2, -2), { ...base, b: true }));
    else if (m[5] || m[6]) runs.push(...inlineRuns(t.slice(1, -1), { ...base, i: true }));
    else if (m[7]) runs.push(...inlineRuns(t.slice(2, -2), { ...base, s: true }));
    else if (m[8]) runs.push(...inlineRuns(t.slice(2, -2), { ...base, mark: true }));
    else if (m[9]) {
      const inner = t.replace(/^!?\[\[|\]\]$/g, "");
      const [target, alias] = inner.split(/\\?\|/);
      const shown = (alias || target.split("#")[0] || target).trim();
      runs.push({ ...base, text: t.startsWith("!") ? `[embedded: ${shown}]` : shown });
    } else if (m[10]) {
      const lm = /^(!?)\[([^\]]*)\]\(([^)\s]+)/.exec(t);
      if (lm[1]) runs.push({ ...base, text: `[image: ${lm[2] || lm[3]}]` });
      else if (/^(https?:|mailto:)/i.test(lm[3])) runs.push(...inlineRuns(lm[2] || lm[3], { ...base, href: lm[3] }));
      else runs.push(...inlineRuns(lm[2] || lm[3], base));
    } else if (m[11]) runs.push({ ...base, br: true, text: "" });
    last = m.index + t.length;
  }
  if (last < src.length) runs.push({ ...base, text: src.slice(last) });
  return runs.filter((r) => r.br || r.text);
}

/* ---------- blocks ---------- */

/**
 * Markdown → blocks: heading, para, item (list item), quote, code, table, hr, pagebreak.
 * @returns {object[]}
 */
export function markdownBlocks(markdown) {
  const lines = stripFrontmatter(String(markdown || "").replace(/\r\n?/g, "\n")).split("\n");
  const blocks = [];
  let para = [];
  let listId = 0;
  let inList = false;
  const flush = () => {
    if (para.length) blocks.push({ type: "para", text: para.join(" ") });
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)/.exec(line);
    if (fence) {
      flush();
      inList = false;
      const code = [];
      for (i += 1; i < lines.length && !lines[i].trim().startsWith(fence[1]); i += 1) code.push(lines[i]);
      blocks.push({ type: "code", lines: code });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    if (/^\s*(\\pagebreak|<!--\s*pagebreak\s*-->)\s*$/i.test(line)) {
      flush();
      blocks.push({ type: "pagebreak" });
      continue;
    }
    if (/^\s*<!--.*-->\s*$/.test(line) || /^\s*%%.*%%\s*$/.test(line)) continue;
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      flush();
      inList = false;
      blocks.push({ type: "heading", level: h[1].length, text: h[2] });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ type: "hr" });
      continue;
    }
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || "")) {
      flush();
      inList = false;
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
      const rows = [cells(line)];
      for (i += 2; i < lines.length && /^\s*\|/.test(lines[i]); i += 1) rows.push(cells(lines[i]));
      i -= 1;
      blocks.push({ type: "table", rows });
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) {
      flush();
      inList = false;
      const callout = /^\[!(\w+)\][+-]?\s*(.*)$/.exec(q[1]);
      if (callout) blocks.push({ type: "quote", text: `**${callout[2] || callout[1][0].toUpperCase() + callout[1].slice(1)}**` });
      else {
        const prev = blocks[blocks.length - 1];
        if (prev?.type === "quote" && prev.open) prev.text += ` ${q[1]}`;
        else blocks.push({ type: "quote", text: q[1], open: true });
      }
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(line);
    if (li) {
      flush();
      const indent = li[1].replace(/\t/g, "    ").length;
      const ordered = /\d/.test(li[2]);
      if (!inList) listId += 1;
      inList = true;
      blocks.push({ type: "item", level: Math.min(2, Math.floor(indent / 2)), ordered, list: listId, task: li[3] ? li[3] !== " " : null, text: li[4] });
      continue;
    }
    if (inList && /^\s{2,}\S/.test(line) && blocks[blocks.length - 1]?.type === "item") {
      blocks[blocks.length - 1].text += ` ${line.trim()}`;
      continue;
    }
    inList = false;
    para.push(line.trim());
  }
  flush();
  for (const b of blocks) delete b.open;
  return blocks;
}

/* ---------- XML ---------- */

function runXml(run, rel) {
  if (run.br) return `<w:r><w:br/></w:r>`;
  const props = [
    run.code ? `<w:rStyle w:val="CodeChar"/>` : run.href ? `<w:rStyle w:val="Hyperlink"/>` : "",
    run.b ? "<w:b/>" : "",
    run.i ? "<w:i/>" : "",
    run.s ? "<w:strike/>" : "",
    run.mark ? `<w:highlight w:val="yellow"/>` : "",
  ].join("");
  const r = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(run.text)}</w:t></w:r>`;
  return run.href ? `<w:hyperlink r:id="${rel(run.href)}">${r}</w:hyperlink>` : r;
}

function paraXml(text, rel, pPr = "", base = {}) {
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inlineRuns(text, base).map((r) => runXml(r, rel)).join("")}</w:p>`;
}

function buildBody(blocks, rel, numFor) {
  const out = [];
  for (const b of blocks) {
    if (b.type === "heading") out.push(paraXml(b.text, rel, `<w:pStyle w:val="Heading${b.level}"/>`));
    else if (b.type === "para") out.push(paraXml(b.text, rel));
    else if (b.type === "quote") out.push(paraXml(b.text, rel, `<w:pStyle w:val="Quote"/>`));
    else if (b.type === "item") {
      const box = b.task == null ? "" : b.task ? "☑ " : "☐ ";
      out.push(paraXml(box + b.text, rel, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${b.level}"/><w:numId w:val="${numFor(b)}"/></w:numPr>`));
    } else if (b.type === "code") {
      for (const l of b.lines.length ? b.lines : [""]) out.push(`<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr><w:r><w:t xml:space="preserve">${xml(l)}</w:t></w:r></w:p>`);
    } else if (b.type === "hr") {
      out.push(`<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="AAAAB0"/></w:pBdr></w:pPr></w:p>`);
    } else if (b.type === "pagebreak") {
      out.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
    } else if (b.type === "table") {
      const cols = Math.max(...b.rows.map((r) => r.length));
      const rows = b.rows
        .map((row, ri) => {
          const cells = Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paraXml(row[ci] || "", rel, "", ri === 0 ? { b: true } : {})}</w:tc>`).join("");
          return `<w:tr>${ri === 0 ? `<w:trPr><w:tblHeader/></w:trPr>` : ""}${cells}</w:tr>`;
        })
        .join("");
      out.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${"<w:gridCol/>".repeat(cols)}</w:tblGrid>${rows}</w:tbl><w:p/>`);
    }
  }
  return out.join("");
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${[
  [1, 36, "1F3864"],
  [2, 28, "2E5395"],
  [3, 24, "1F3763"],
  [4, 22, "2E5395"],
  [5, 22, "2E5395"],
  [6, 22, "1F3763"],
]
  .map(
    ([n, sz, color]) =>
      `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${n < 3 ? 280 : 200}" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr></w:style>`,
  )
  .join("\n")}
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="40"/><w:contextualSpacing/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="AAAAB0"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:i/><w:color w:val="555560"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:shd w:val="clear" w:color="auto" w:fill="F3F3F5"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/><w:shd w:val="clear" w:color="auto" w:fill="F3F3F5"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="AAAAB0"/><w:left w:val="single" w:sz="4" w:color="AAAAB0"/><w:bottom w:val="single" w:sz="4" w:color="AAAAB0"/><w:right w:val="single" w:sz="4" w:color="AAAAB0"/><w:insideH w:val="single" w:sz="4" w:color="AAAAB0"/><w:insideV w:val="single" w:sz="4" w:color="AAAAB0"/></w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;

function numberingXml(nums) {
  const lvl = (ilvl, fmt, text) =>
    `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (ilvl + 1)}" w:hanging="360"/></w:pPr>${fmt === "bullet" ? `<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr>` : ""}</w:lvl>`;
  const bullet = `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "bullet", "")}${lvl(1, "bullet", "o").replace("Symbol", "Courier New").replace("Symbol", "Courier New")}${lvl(2, "bullet", "").replace(/Symbol/g, "Wingdings")}</w:abstractNum>`;
  const decimal = `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%2.")}${lvl(2, "lowerRoman", "%3.")}</w:abstractNum>`;
  const instances = nums
    .map((n) =>
      n.ordered
        ? `<w:num w:numId="${n.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`
        : `<w:num w:numId="${n.id}"><w:abstractNumId w:val="0"/></w:num>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${bullet}${decimal}${instances}</w:numbering>`;
}

/**
 * @param {string} markdown
 * @param {{ title?: string }} [opts] title is added as Heading 1 when the note has none
 * @returns {Uint8Array}
 */
export function noteToDocx(markdown, opts = {}) {
  const blocks = markdownBlocks(markdown);
  if (opts.title && !blocks.some((b) => b.type === "heading" && b.level === 1)) blocks.unshift({ type: "heading", level: 1, text: String(opts.title) });
  if (!blocks.length) blocks.push({ type: "para", text: "" });
  const links = new Map();
  const rel = (href) => {
    if (!links.has(href)) links.set(href, `rIdL${links.size + 1}`);
    return links.get(href);
  };
  // One numbering instance per list, so every numbered list starts again at 1.
  const nums = [];
  const byList = new Map();
  const numFor = (item) => {
    const key = `${item.list}|${item.ordered}`;
    if (!byList.has(key)) {
      const id = nums.length + 1;
      nums.push({ id, ordered: item.ordered });
      byList.set(key, id);
    }
    return byList.get(key);
  };
  const body = buildBody(blocks, rel, numFor);
  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1224" w:right="1224" w:bottom="1224" w:left="1224" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>` +
    [...links].map(([href, id]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xml(href)}" TargetMode="External"/>`).join("") +
    `</Relationships>`;
  const types =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return zipStore({
    "[Content_Types].xml": types,
    "_rels/.rels": rootRels,
    "word/document.xml": document,
    "word/_rels/document.xml.rels": rels,
    "word/styles.xml": STYLES,
    "word/numbering.xml": numberingXml(nums),
  });
}
