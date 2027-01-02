/**
 * Charts on the Word page. The free (Apache-2.0) core shows a grey box for a chart until something is installed in its
 * public drawing slot (`installDrawingRenderers` in `@docx-editor.dev/core/store`). This installs Kula's own drawing
 * (js/core/chartDraw.js) there. Written from the slot's types; nothing here comes from the project's paid packages.
 */
import { installDrawingRenderers, lowerDrawingTextBody, readOoxmlPart } from "@docx-editor.dev/core/store";
import { layoutChart, readChart } from "../../js/core/chartDraw.js";

const EMU = 9525, NAMES = { ink: "595959", grid: "D9D9D9", axis: "A6A6A6", page: "FFFFFF" };
const isEl = (n) => typeof n?.localName === "string";
const reader = {
  kids: (el) => el.children.filter(isEl),
  name: (el) => el.localName,
  attr: (el, name) => { const v = el.attributes.find((a) => a.localName === name)?.value; return v === undefined || v === "" ? undefined : String(v); },
  text: (el) => el.children.map((n) => (isEl(n) ? reader.text(n) : n.value ?? "")).join(""),
};
const find = (el, name) => { if (el.localName === name) return el; for (const k of reader.kids(el)) { const hit = find(k, name); if (hit) return hit; } return null; };
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const hex = (c) => (c ? NAMES[c] || c : null);

function labelStory(t, id) {
  const xml = `<a:txBody xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" wrap="none"/><a:p><a:pPr algn="${{ left: "l", center: "ctr", right: "r" }[t.align]}"/><a:r><a:rPr lang="en-US" sz="${Math.round(t.size * 75)}"${t.bold ? ' b="1"' : ""}><a:solidFill><a:srgbClr val="${hex(t.color)}"/></a:solidFill></a:rPr><a:t>${esc(t.text)}</a:t></a:r></a:p></a:txBody>`;
  const read = readOoxmlPart(xml, { name: id });
  if (!read.ok) return null;
  const low = lowerDrawingTextBody(read.part.root, id, { fontSlot: "minor", color: null });
  return typeof low === "string" ? null : low;
}

function drawChart(anchor, extent, { resolveChartPart, resolveSchemeColor }) {
  const ref = find(anchor, "chart"), part = ref && resolveChartPart?.(ref);
  if (!part) return null;
  const model = readChart(part.chartSpace, reader, { scheme: (name) => resolveSchemeColor?.(name) || null });
  if (!model) return null; // a kind Kula doesn't draw: the page keeps its labelled box
  const { shapes, texts } = layoutChart(model, extent.cx / EMU, extent.cy / EMU);
  const components = shapes.map((s) => ({
    subpathsEmu: [s.points.map(([x, y]) => ({ x: Math.round(x * EMU), y: Math.round(y * EMU) }))], subpathsClosed: [s.closed],
    fillHex: hex(s.fill), fillAlpha: s.alpha ?? 1, strokeHex: s.width ? hex(s.stroke) : null, strokeAlpha: s.alpha ?? 1, strokeWidthEmu: s.stroke ? Math.round((s.width || 0) * EMU) : 0, strokeJoin: "round", ...(s.dash ? { strokeDash: [4, 3] } : {}),
  }));
  const groupTextboxes = [];
  texts.forEach((t, i) => {
    const story = labelStory(t, `${part.partName}#kula:${i}`);
    if (!story) return;
    groupTextboxes.push({
      memberNodeId: `${ref.id}#kula:${i}`, frameEmu: { x: Math.round(t.x * EMU), y: Math.round(t.y * EMU), cx: Math.max(1, Math.round(t.w * EMU)), cy: Math.round(t.h * EMU) }, rotationDegrees: ((t.turn || 0) + 360) % 360,
      story: { contentNodeId: story.content.id, content: story.content, insetsEmu: { top: 0, right: 0, bottom: 0, left: 0 }, verticalAnchor: "center", autofit: "none", fillHex: null, strokeHex: null, strokeWidthEmu: 0, drawingText: true },
    });
  });
  return { vectorShape: { extentEmu: { cx: extent.cx, cy: extent.cy }, subpathsEmu: components.flatMap((c) => c.subpathsEmu), fillHex: null, strokeHex: null, strokeWidthEmu: 0, components }, groupTextboxes };
}

let done = false;
export function installKulaCharts() { if (!done) { done = true; installDrawingRenderers({ chart: drawChart }); } }
