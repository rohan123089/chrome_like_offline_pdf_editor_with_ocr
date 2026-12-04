/** Styles for the Keep wall. Tokens only (tokens.css): no colours, fonts, radii or durations written out here. */
export const KEEP_CSS = `
.kpLayer{position:fixed;inset:0;z-index:10040;display:grid;grid-template-columns:220px 1fr;grid-template-rows:auto 1fr;background:var(--bg);color:var(--ink);font-family:var(--font-ui);font-size:var(--fs-ui);line-height:var(--lh-body)}
.kpLayer[hidden]{display:none!important}
.kpTop{grid-column:1 / -1;display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line)}
.kpBrand{font-size:var(--fs-title);font-weight:600;margin-right:8px}
.kpSearch{flex:1 1 280px;max-width:520px;font:inherit;color:inherit;padding:8px 12px;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--surface)}
.kpGrow{flex:1}
.kpBtn{font:inherit;color:inherit;padding:8px 14px;border:1px solid var(--line);border-radius:var(--radius-card);background:transparent;cursor:pointer}
.kpBtn:hover{background:var(--surface)}
.kpBtn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.kpBtn[disabled]{opacity:.5;cursor:default}
.kpLayer :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.kpRail{padding:12px 8px;border-right:1px solid var(--line);overflow:auto;display:flex;flex-direction:column;gap:2px}
.kpRailHead{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);padding:12px 12px 4px}
.kpRailItem{display:flex;align-items:center;gap:8px;width:100%;font:inherit;color:inherit;text-align:left;padding:8px 12px;border:0;border-radius:var(--radius-card);background:transparent;cursor:pointer}
.kpRailItem:hover{background:var(--surface)}
.kpRailItem[aria-current="true"]{background:var(--accent);color:var(--accent-ink)}
.kpRailItem[data-drop="1"]{outline:2px dashed var(--accent);outline-offset:-2px}
.kpRailItem .n{margin-left:auto;font-size:var(--fs-label);color:var(--muted)}
.kpRailItem[aria-current="true"] .n{color:var(--accent-ink)}
.kpMain{display:flex;flex-direction:column;min-width:0;min-height:0}
.kpAdd{display:flex;gap:8px;padding:12px 16px 0;max-width:640px;width:100%;align-self:center;box-sizing:border-box}
.kpAdd textarea{flex:1;font:inherit;color:inherit;resize:none;height:42px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--surface)}
.kpScroll{flex:1;min-height:0;overflow:auto;padding:16px;position:relative}
.kpSpace{position:relative;width:100%}
.kpSlot{position:absolute;top:0;left:0;will-change:transform}
.kpSlot[data-dragging="1"]{z-index:5;pointer-events:none}
.kpCard{position:relative;box-sizing:border-box;padding:var(--pad-card);border:1px solid var(--line);border-radius:var(--radius-card);background:var(--tint-plain);color:var(--ink);cursor:pointer;overflow:hidden;user-select:none}
.kpCard[data-color="butter"],.kpExpand[data-color="butter"]{background:var(--tint-butter)}
.kpCard[data-color="blush"],.kpExpand[data-color="blush"]{background:var(--tint-blush)}
.kpCard[data-color="sage"],.kpExpand[data-color="sage"]{background:var(--tint-sage)}
.kpCard[data-color="sky"],.kpExpand[data-color="sky"]{background:var(--tint-sky)}
.kpCard[data-color="lilac"],.kpExpand[data-color="lilac"]{background:var(--tint-lilac)}
.kpCard[data-color="teal"],.kpExpand[data-color="teal"]{background:var(--tint-teal)}
.kpCard[data-color="rose"],.kpExpand[data-color="rose"]{background:var(--tint-rose)}
.kpSlot{outline:none}
.kpSlot:focus-visible>.kpCard{outline:2px solid var(--accent);outline-offset:0}
.kpCard[data-lifted="1"]{box-shadow:var(--shadow-lg)}
.kpGap{position:absolute;top:0;left:0;box-sizing:border-box;border:2px dashed var(--line-strong);border-radius:var(--radius-card)}
.kpTitle{font-weight:600;font-size:var(--fs-read);overflow-wrap:anywhere;margin-bottom:6px}
.kpLine{overflow-wrap:anywhere;margin:2px 0;font-size:var(--fs-ui)}
.kpItem{display:flex;gap:8px;align-items:flex-start;margin:3px 0;overflow-wrap:anywhere}
.kpBox{flex:none;width:16px;height:16px;margin-top:3px;box-sizing:border-box;border:2px solid var(--ink-2-on-tint);border-radius:calc(var(--radius-card) / 2);background:transparent;cursor:pointer;padding:0;position:relative}
.kpBox[data-done="1"]{background:var(--ink-2-on-tint)}
.kpBox[data-done="1"]::after{content:"";position:absolute;left:3px;top:0;width:4px;height:8px;border:solid var(--bg);border-width:0 2px 2px 0;transform:rotate(45deg)}
.kpItem[data-done="1"] .t{text-decoration:line-through;color:var(--ink-2-on-tint)}
.kpMore,.kpMeta{font-size:var(--fs-label);color:var(--ink-2-on-tint)}
.kpMeta{margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.kpChip{font-size:var(--fs-label);padding:2px 8px;border:1px solid var(--ink-2-on-tint);border-radius:var(--radius-lg);color:var(--ink-2-on-tint);background:transparent}
.kpPin{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--ink-2-on-tint);margin-bottom:4px}
.kpStrip{margin:10px calc(var(--pad-card) * -1) calc(var(--pad-card) * -1);border-top:1px solid var(--line);background:var(--surface);color:var(--ink);display:flex;flex-direction:column;min-height:36px}
.kpStrip img{display:block;width:100%;max-height:200px;object-fit:cover}
.kpStrip .s{padding:8px var(--pad-card);font-size:var(--fs-label);overflow-wrap:anywhere}
.kpStrip .s b{display:block;font-size:var(--fs-ui);font-weight:600}
.kpEmpty,.kpNote{margin:48px auto;max-width:420px;text-align:center;color:var(--muted)}
.kpEmpty b{display:block;color:var(--ink);font-size:var(--fs-title);margin-bottom:8px}
.kpScrim{position:fixed;inset:0;z-index:10050;background:var(--ink);opacity:.35}
.kpOpenWrap{position:fixed;inset:0;z-index:10051;display:flex;align-items:center;justify-content:center;padding:24px;pointer-events:none}
.kpExpand{pointer-events:auto;width:min(640px,100%);max-height:100%;display:flex;flex-direction:column;box-sizing:border-box;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--tint-plain);color:var(--ink);box-shadow:var(--shadow-lg);transform-origin:top left}
.kpExpBody{padding:var(--pad-card);overflow:auto;flex:1;min-height:120px}
.kpExpTitle{width:100%;box-sizing:border-box;font:inherit;font-size:var(--fs-title);font-weight:600;color:inherit;background:transparent;border:0;padding:4px 0;margin-bottom:8px}
.kpExpText{width:100%;box-sizing:border-box;min-height:200px;font:inherit;font-size:var(--fs-read);color:inherit;background:transparent;border:0;resize:vertical;padding:0}
.kpExpText[readonly]{opacity:.9}
.kpExpItems .kpItem{align-items:center}
.kpItemInput{flex:1;min-width:0;font:inherit;color:inherit;background:transparent;border:0;border-bottom:1px solid transparent;padding:2px 0}
.kpItemInput:focus{border-bottom-color:var(--line-strong)}
.kpFold{font:inherit;font-size:var(--fs-label);color:var(--ink-2-on-tint);background:transparent;border:0;cursor:pointer;padding:8px 0;text-decoration:underline}
.kpBar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px var(--pad-card);border-top:1px solid var(--line)}
.kpSwatches{display:flex;gap:6px}
.kpSwatch{width:24px;height:24px;border-radius:50%;border:1px solid var(--line-strong);padding:0;cursor:pointer;background:var(--tint-plain)}
.kpSwatch[data-c="butter"]{background:var(--tint-butter)}.kpSwatch[data-c="blush"]{background:var(--tint-blush)}.kpSwatch[data-c="sage"]{background:var(--tint-sage)}.kpSwatch[data-c="sky"]{background:var(--tint-sky)}.kpSwatch[data-c="lilac"]{background:var(--tint-lilac)}.kpSwatch[data-c="teal"]{background:var(--tint-teal)}.kpSwatch[data-c="rose"]{background:var(--tint-rose)}
.kpSwatch[aria-pressed="true"]{outline:2px solid var(--accent);outline-offset:2px}
.kpLabelIn{font:inherit;color:inherit;background:transparent;border:1px solid var(--line);border-radius:var(--radius-card);padding:4px 8px;width:140px}
.kpLive{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.kpImport{position:fixed;inset:0;z-index:10060;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--scrim, var(--bg))}
.kpImportCard{width:min(680px,100%);max-height:92vh;overflow:auto;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:var(--radius-card);padding:20px;display:flex;flex-direction:column;gap:12px;box-shadow:var(--shadow-lg)}
.kpImportCard h2{margin:0;font-size:var(--fs-title)}
.kpImportCard table{border-collapse:collapse;width:100%;font-size:var(--fs-ui)}
.kpImportCard td,.kpImportCard th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
.kpImportCard th{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);font-weight:400}
.kpRow{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.kpWarn{color:var(--ink);border-left:3px solid var(--accent);padding-left:10px}
@media (prefers-reduced-motion:reduce){.kpSlot{will-change:auto}}
`;

export function ensureKeepCss(doc = document) {
  if (doc.getElementById("keepCss")) return;
  const s = doc.createElement("style");
  s.id = "keepCss";
  s.textContent = KEEP_CSS;
  doc.head.append(s);
}
