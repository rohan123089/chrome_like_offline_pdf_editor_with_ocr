/** Styles for the Keep wall. Tokens only (tokens.css): no colours, fonts, radii or durations written out here. */
export const KEEP_CSS = `
.kpLayer{position:fixed;inset:0;z-index:10040;display:grid;grid-template-columns:232px 1fr;background:var(--bg);color:var(--ink);font-family:var(--font-ui);font-size:var(--fs-ui);line-height:var(--lh-body)}
.kpLayer[hidden]{display:none!important}
.kpBtn{font:inherit;color:inherit;padding:8px 14px;border:1px solid var(--line);border-radius:var(--radius-card);background:transparent;cursor:pointer}
.kpBtn:hover{background:var(--surface)}
.kpBtn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.kpBtn[disabled]{opacity:.5;cursor:default}
.kpLayer :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.kpIcon{display:inline-flex;flex:none;align-items:center;justify-content:center}
.kpRail{padding:16px 10px;border-right:1px solid var(--line);overflow:auto;display:flex;flex-direction:column;gap:2px;background:var(--bg)}
.kpBrand{display:flex;align-items:center;gap:10px;padding:4px 12px 16px;font-family:var(--font-heading,var(--font-ui));font-size:var(--fs-title);font-weight:600}
.kpDot{width:22px;height:22px;border-radius:50%;background:var(--accent)}
.kpRailItem{display:flex;align-items:center;gap:12px;width:100%;font:inherit;color:inherit;text-align:left;padding:9px 14px;border:0;border-radius:var(--radius-lg);background:transparent;cursor:pointer}
.kpRailItem .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kpRailItem:hover{background:var(--surface)}
.kpRailItem[aria-current="true"]{background:color-mix(in srgb,var(--accent) 16%,var(--bg));font-weight:600}
.kpRailItem[data-drop="1"]{outline:2px dashed var(--accent);outline-offset:-2px}
.kpRailItem .n{margin-left:auto;font-size:var(--fs-label);color:var(--muted)}
.kpRailHead{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);padding:14px 14px 4px}
.kpPageDot{flex:none;width:14px;height:14px;margin:2px;border-radius:50%;background:var(--accent);border:1px solid var(--line-strong)}
.kpPageDot[data-c="butter"]{background:var(--tint-butter)}.kpPageDot[data-c="blush"]{background:var(--tint-blush)}.kpPageDot[data-c="sage"]{background:var(--tint-sage)}.kpPageDot[data-c="sky"]{background:var(--tint-sky)}.kpPageDot[data-c="lilac"]{background:var(--tint-lilac)}.kpPageDot[data-c="teal"]{background:var(--tint-teal)}.kpPageDot[data-c="rose"]{background:var(--tint-rose)}
.kpNewPage{color:var(--muted)}
.kpNewPage .kpPlus{flex:none;width:18px;text-align:center}
.kpPageNew{padding:2px 6px}
.kpPageIn{width:100%;box-sizing:border-box;font:inherit;color:inherit;padding:7px 12px;border:1px solid var(--accent);border-radius:var(--radius-lg);background:var(--surface)}
.kpPageName{width:100%;box-sizing:border-box}
.kpHint{margin:16px 12px 0;font-size:var(--fs-label);color:var(--muted)}
.kpToolbar{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:16px 16px 0}
.kpCompose{position:relative;flex:1 1 220px;min-width:220px;max-width:640px;display:flex;align-items:flex-start;gap:4px;padding:2px 4px 2px 0;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;box-shadow:none}
.kpCompose textarea{flex:1;min-width:0;font:inherit;color:inherit;resize:none;overflow:hidden;height:42px;max-height:200px;padding:9px 4px;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;box-sizing:border-box}
.kpCompose textarea:focus,.kpCompose textarea:focus-visible{outline:none!important;border:0!important;box-shadow:none!important}
.kpCompose:focus-within{border-bottom-color:var(--accent)}
.kpIconBtn{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;margin-top:2px;color:var(--muted);background:transparent;border:0;border-radius:50%;cursor:pointer}
.kpIconBtn[aria-pressed="true"]{background:var(--accent);color:var(--accent-ink)}
.kpIconBtn:hover{background:var(--bg);color:var(--ink)}
.kpPlusWrap{position:relative}
.kpPlusMenu{position:absolute;bottom:calc(100% + 6px);left:0;z-index:8;min-width:180px;padding:6px;border:1px solid var(--line);border-radius:calc(var(--radius-card) * 1.25);background:var(--surface);box-shadow:var(--shadow-lg);display:flex;flex-direction:column;gap:2px}
.kpPlusMenu[hidden]{display:none}
.kpPlusItem{display:flex;align-items:center;gap:10px;width:100%;font:inherit;color:inherit;text-align:left;padding:8px 10px;border:0;border-radius:var(--radius-lg);background:transparent;cursor:pointer}
.kpPlusItem:hover{background:var(--bg)}
.kpPlusItem .kpIcon{color:var(--muted)}
.kpSearchBox{flex:0 1 200px;min-width:130px;display:flex;align-items:center;gap:8px;padding:0 12px;height:42px;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--surface);color:var(--muted)}
.kpSearchBox:focus-within{border-color:var(--accent)}
.kpSearch{flex:1;min-width:0;font:inherit;color:var(--ink);border:0;background:transparent;padding:0}
.kpSearch:focus-visible{outline:none}
.kpLayer.isPage .kpClose{display:none}
.kpLayer:not(.isPage) .kpViewBar{margin-left:auto}
.kpLayer.isPage .kpViewBar{margin-left:auto}
.kpMain{display:flex;flex-direction:column;min-width:0;min-height:0}
.kpScroll{flex:1;min-height:0;overflow:auto;padding:16px;position:relative;overscroll-behavior:contain}
.kpSpace{position:relative;width:100%}
.kpSlot{position:absolute;top:0;left:0;will-change:transform;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}
.kpSlot img{-webkit-user-drag:none;user-drag:none}
.kpSlot[data-dragging="1"]{z-index:6;pointer-events:none}
.kpSlot[data-settling="1"]{z-index:5}
.kpLayer.isDragging,.kpLayer.isDragging *{cursor:grabbing!important}
.kpCard{position:relative;box-sizing:border-box;padding:var(--pad-card);border:1px solid transparent;border-radius:calc(var(--radius-card) * 1.5);box-shadow:var(--shadow-sm,none);background:var(--tint-plain);color:var(--ink);cursor:pointer;overflow:hidden;user-select:none}
.kpCard:not([data-color]),.kpCard[data-color="plain"]{border-color:var(--line)}
.kpCard[data-color="butter"],.kpExpand[data-color="butter"]{background:var(--tint-butter)}
.kpCard[data-color="blush"],.kpExpand[data-color="blush"]{background:var(--tint-blush)}
.kpCard[data-color="sage"],.kpExpand[data-color="sage"]{background:var(--tint-sage)}
.kpCard[data-color="sky"],.kpExpand[data-color="sky"]{background:var(--tint-sky)}
.kpCard[data-color="lilac"],.kpExpand[data-color="lilac"]{background:var(--tint-lilac)}
.kpCard[data-color="teal"],.kpExpand[data-color="teal"]{background:var(--tint-teal)}
.kpCard[data-color="rose"],.kpExpand[data-color="rose"]{background:var(--tint-rose)}
.kpSlot{outline:none}
.kpSlot:focus-visible>.kpCard{outline:2px solid var(--accent);outline-offset:0}
.kpCard{transition:box-shadow var(--dur-settle) var(--ease-settle)}
.kpCard[data-lifted="1"]{box-shadow:var(--shadow-lg),0 18px 36px -12px color-mix(in srgb,var(--ink) 28%,transparent)}
.kpGap{position:absolute;top:0;left:0;box-sizing:border-box;border:2px dashed var(--line-strong);border-radius:calc(var(--radius-card) * 1.5);background:color-mix(in srgb,var(--accent) 6%,transparent);pointer-events:none;animation:kpGapIn var(--dur-lift) var(--ease-out)}
@keyframes kpGapIn{from{opacity:0}to{opacity:1}}
.kpTitle{font-family:var(--font-heading,var(--font-ui));font-weight:600;font-size:var(--fs-read);overflow-wrap:anywhere;margin-bottom:6px}
.kpLine{overflow-wrap:anywhere;margin:2px 0;font-size:var(--fs-ui)}
.kpItem{display:flex;gap:8px;align-items:flex-start;margin:3px 0;overflow-wrap:anywhere}
.kpBox{flex:none;width:16px;height:16px;margin-top:3px;box-sizing:border-box;border:2px solid var(--ink-2-on-tint);border-radius:calc(var(--radius-card) / 2);background:transparent;cursor:pointer;padding:0;position:relative}
.kpBox[data-done="1"]{background:var(--ink-2-on-tint)}
.kpBox[data-done="1"]::after{content:"";position:absolute;left:3px;top:0;width:4px;height:8px;border:solid var(--bg);border-width:0 2px 2px 0;transform:rotate(45deg)}
.kpItem[data-done="1"] .t{text-decoration:line-through;color:var(--ink-2-on-tint)}
.kpMore,.kpMeta{font-size:var(--fs-label);color:var(--ink-2-on-tint)}
.kpMeta{margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.kpChip{font-size:var(--fs-label);font-weight:600;padding:3px 10px;border:0;border-radius:var(--radius-lg);color:var(--ink);background:color-mix(in srgb,var(--ink) 10%,transparent)}
.kpPin{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--ink-2-on-tint);margin-bottom:4px}
.kpStrip{margin:10px calc(var(--pad-card) * -1) calc(var(--pad-card) * -1);background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);display:flex;flex-direction:row;align-items:stretch;min-height:44px}
.kpStrip img{display:block;flex:none;width:56px;object-fit:cover}
.kpStrip .s{flex:1;min-width:0;padding:8px var(--pad-card);font-size:var(--fs-label);overflow-wrap:anywhere;color:var(--ink-2-on-tint)}
.kpStrip .s b{display:block;font-size:var(--fs-ui);font-weight:600;color:var(--ink)}
.kpStrip[data-kind="photo"]{flex-direction:column}
.kpStrip[data-kind="photo"] img{width:100%;max-height:220px}
.kpEmpty,.kpNote{margin:48px auto;max-width:420px;text-align:center;color:var(--muted)}
.kpEmpty b{display:block;color:var(--ink);font-size:var(--fs-title);margin-bottom:8px}
.kpScrim{position:fixed;inset:0;z-index:10050;background:var(--ink);opacity:.35}
.kpOpenWrap{position:fixed;inset:0;z-index:10051;display:flex;align-items:center;justify-content:center;padding:24px;pointer-events:none}
/* Free-form open card: paper sheet, not a framed dialog. Beat the shell's global
   textarea/input border + accent focus (those were drawing the orange box). */
.kpExpand{pointer-events:auto;width:min(640px,100%);max-height:100%;display:flex;flex-direction:column;box-sizing:border-box;border:0;border-radius:calc(var(--radius-card) * 1.25);background:var(--tint-plain);color:var(--ink);box-shadow:var(--shadow-md,var(--shadow-sm));transform-origin:top left}
.kpExpBody{padding:22px 28px 16px;overflow:auto;flex:1;min-height:120px}
.kpExpand input.kpExpTitle,.kpExpand textarea.kpExpText,.kpExpand .kpItemInput{
  width:100%;box-sizing:border-box;font:inherit;color:inherit;background:transparent!important;
  border:0!important;border-radius:0!important;box-shadow:none!important;outline:none!important;padding:0
}
.kpExpand input.kpExpTitle{font-family:var(--font-heading,var(--font-ui));font-size:var(--fs-page);font-weight:600;padding:4px 0;margin-bottom:12px}
.kpExpand textarea.kpExpText{min-height:220px;font-size:var(--fs-read);line-height:var(--lh-body);resize:none;overflow:hidden;field-sizing:content}
.kpExpand input.kpExpTitle:focus,.kpExpand textarea.kpExpText:focus,.kpExpand .kpItemInput:focus,
.kpExpand input.kpExpTitle:focus-visible,.kpExpand textarea.kpExpText:focus-visible{border:0!important;outline:none!important;box-shadow:none!important;caret-color:var(--accent)}
.kpExpText[readonly]{opacity:.9}
.kpExpItems .kpItem{align-items:center}
.kpItemInput{flex:1;min-width:0;font:inherit;color:inherit;background:transparent;border:0;border-bottom:1px solid transparent;padding:2px 0}
.kpItemInput:focus{border-bottom-color:var(--line-strong)}
.kpFold{font:inherit;font-size:var(--fs-label);color:var(--ink-2-on-tint);background:transparent;border:0;cursor:pointer;padding:8px 0;text-decoration:underline}
.kpBar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:12px 28px 16px;border-top:1px solid color-mix(in srgb,var(--ink) 8%,transparent)}
.kpBar .kpBtn{border-color:transparent;border-radius:var(--radius-lg)}
.kpBar .kpBtn:hover{background:color-mix(in srgb,var(--ink) 10%,transparent)}
.kpBar .kpIconBtn{margin:0;color:var(--ink-2-on-tint)}
.kpBar .kpIconBtn:hover{background:color-mix(in srgb,var(--ink) 10%,transparent);color:var(--ink)}
.kpSwatches{display:flex;gap:6px}
.kpSwatch{width:28px;height:28px;border-radius:50%;border:1px solid var(--line-strong);padding:0;cursor:pointer;background:var(--tint-plain);flex:none}
.kpSwatch[data-c="butter"]{background:var(--tint-butter)}.kpSwatch[data-c="blush"]{background:var(--tint-blush)}.kpSwatch[data-c="sage"]{background:var(--tint-sage)}.kpSwatch[data-c="sky"]{background:var(--tint-sky)}.kpSwatch[data-c="lilac"]{background:var(--tint-lilac)}.kpSwatch[data-c="teal"]{background:var(--tint-teal)}.kpSwatch[data-c="rose"]{background:var(--tint-rose)}
.kpSwatch[aria-pressed="true"]{outline:2px solid var(--accent);outline-offset:2px}
.kpColorPick{display:flex;align-items:center;gap:0;min-height:28px}
.kpColorNow{outline:2px solid var(--accent);outline-offset:2px}
.kpColorTray{display:flex;align-items:center;gap:6px;margin-left:0;overflow:hidden;max-width:0;opacity:0;transform:translateX(-8px);pointer-events:none;transition:max-width var(--dur-open) var(--ease-out),opacity var(--dur-lift) var(--ease-out),transform var(--dur-open) var(--ease-out),margin-left var(--dur-open) var(--ease-out)}
.kpColorPick[data-open="1"] .kpColorTray{max-width:280px;margin-left:8px;opacity:1;transform:none;pointer-events:auto}
@media (prefers-reduced-motion:reduce){.kpColorTray{transition:none}}
.kpLabelIn{font:inherit;font-size:var(--fs-label);color:inherit;background:transparent;border:0;border-bottom:1px solid var(--line-strong);border-radius:0;padding:2px 0;width:120px}
.kpLabelIn:focus{outline:none;border-bottom-color:var(--accent)}
.kpLabelAdd{font:inherit;font-size:var(--fs-label);font-weight:600;color:var(--ink-2-on-tint);background:transparent;border:0;padding:3px 2px;cursor:pointer}
.kpLabelAdd:hover{color:var(--ink)}
.kpChipX{margin-left:6px;opacity:.55;font-weight:400}
.kpExpHead{display:flex;align-items:center;gap:8px;padding:10px 12px 0 var(--pad-card)}
.kpExpKind{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--ink-2-on-tint)}
.kpExpHead .kpIconBtn{margin:0;color:var(--ink-2-on-tint)}
.kpExpHead .kpIconBtn[aria-pressed="true"]{color:var(--ink);background:color-mix(in srgb,var(--ink) 12%,transparent)}
.kpAttach{margin-top:16px}
.kpAttachHead{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--ink-2-on-tint);margin-bottom:6px}
.kpAttachRow{display:flex;align-items:stretch;border-radius:var(--radius-card);background:color-mix(in srgb,var(--ink) 9%,transparent);overflow:hidden}
.kpAttachRow img{flex:none;width:72px;height:72px;object-fit:cover}
.kpAttachRow .s{display:flex;flex-direction:column;justify-content:center;gap:2px;padding:10px 14px;min-width:0;overflow-wrap:anywhere;font-size:var(--fs-label);color:var(--ink-2-on-tint)}
.kpAttachRow .s b{font-size:var(--fs-ui);color:var(--ink)}
.kpAddItem .kpPlus{flex:none;width:16px;text-align:center;color:var(--ink-2-on-tint)}
.kpExpMeta{padding:8px var(--pad-card) 12px}
.kpExpChips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.kpExpChips .kpChip{cursor:default}
.kpExpChips button.kpChip{display:inline-flex;align-items:center;cursor:pointer;font:inherit;font-size:var(--fs-label);font-weight:600}
.kpExpEdited{margin-top:8px;font-size:var(--fs-label);color:var(--ink-2-on-tint)}
.kpSwatch[aria-pressed="true"]{box-shadow:inset 0 0 0 2px var(--bg)}
.kpToolbar{position:relative}
.kpViewBar{display:flex;align-items:center;gap:4px;flex:none;margin-left:auto;padding:0 4px;min-height:42px}
.kpBgSeg{display:flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--surface)}
.kpBgSeg .kpIconBtn{margin:0;width:30px;height:30px}
.kpViewBar .kpIconBtn{margin:0}
.kpViewSep{width:1px;height:22px;margin:0 6px;background:var(--line)}
.kpZoomLabel{font-size:var(--fs-label);color:var(--muted);min-width:7.5em;text-align:center;user-select:none}
.kpStyleBtn{display:inline-flex;align-items:center;gap:8px;height:42px}
.kpStylePanel{position:absolute;top:100%;right:16px;z-index:6;width:min(320px,calc(100% - 32px));margin-top:6px;padding:14px;border:1px solid var(--line);border-radius:calc(var(--radius-card) * 1.5);background:var(--surface);box-shadow:var(--shadow-lg);display:flex;flex-direction:column;gap:12px}
.kpStylePanel[hidden]{display:none}
.kpStyleHead{font-weight:600}
.kpSegLabel{font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted);margin-bottom:4px}
.kpSeg{display:flex;padding:3px;gap:2px;border-radius:var(--radius-lg);background:var(--bg);border:1px solid var(--line)}
.kpSeg button{flex:1;font:inherit;color:inherit;padding:6px 8px;border:0;border-radius:var(--radius-lg);background:transparent;cursor:pointer}
.kpSeg button[aria-pressed="true"]{background:var(--accent);color:var(--accent-ink)}
.kpStyleNote{margin:0;font-size:var(--fs-label);color:var(--muted)}
.kpLayer[data-bg="dots"] .kpScroll{background-image:radial-gradient(color-mix(in srgb,var(--ink) 18%,transparent) 1.2px,transparent 1.4px);background-size:20px 20px}
.kpLayer[data-bg="grid"] .kpScroll{background-image:linear-gradient(color-mix(in srgb,var(--ink) 9%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--ink) 9%,transparent) 1px,transparent 1px);background-size:24px 24px}
.kpLayer[data-size="compact"]{--pad-card:10px;--gap-card:8px;font-size:13px}
.kpLayer[data-size="large"]{--pad-card:18px;--gap-card:16px;font-size:15px}
.kpBtn.kpDanger{color:var(--ink);border-color:var(--accent)}
.kpSketch{pointer-events:auto;width:min(940px,100%);max-height:100%;display:flex;flex-direction:column;box-sizing:border-box;border:1px solid var(--line);border-radius:calc(var(--radius-card) * 2);background:var(--bg);color:var(--ink);box-shadow:var(--shadow-lg);overflow:hidden}
.kpSketchHead{padding:12px var(--pad-card) 0;font-family:var(--font-heading,var(--font-ui));font-size:var(--fs-title);font-weight:600}
.kpSketchStage{padding:12px var(--pad-card);overflow:auto}
.kpSketchCanvas{display:block;box-sizing:border-box;width:100%;height:auto;aspect-ratio:900 / 560;border:1px solid var(--line);border-radius:var(--radius-card);background:var(--surface);touch-action:none;cursor:crosshair}
.kpSketchBar{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;padding:10px var(--pad-card);border-top:1px solid var(--line)}
.kpPens{display:flex;gap:6px;align-items:center}
.kpPen{width:26px;height:26px;padding:0;border-radius:50%;border:2px solid var(--bg);background:var(--pen);box-shadow:0 0 0 1px var(--line-strong);cursor:pointer}
.kpPen[aria-pressed="true"],.kpPenSize[aria-pressed="true"]{box-shadow:0 0 0 2px var(--accent)}
.kpPenSize{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;border:1px solid var(--line);border-radius:50%;background:var(--surface);cursor:pointer}
.kpPenSize span{display:block;border-radius:50%;background:var(--ink)}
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
